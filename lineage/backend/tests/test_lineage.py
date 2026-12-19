# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.
"""
Unit tests for the lineage graph builder.

The fake store stands in for the host: ``visible`` sets play the part of the
DAO base filters, so these tests pin down that nothing the current user cannot
see is put into a graph.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any, TypeVar

import pytest
from apache_superset.lineage.lineage import (
    LineageBuilder,
    LineageNotFoundError,
)

T = TypeVar("T")


@dataclass
class Database:
    id: int
    database_name: str | None
    backend: str | None = "postgresql"


@dataclass
class Dataset:
    id: int
    table_name: str | None
    schema: str | None
    database_id: int | None


@dataclass
class Chart:
    id: int
    slice_name: str | None
    datasource_id: int | None
    datasource_type: str | None = "table"
    viz_type: str | None = "table"
    datasource_name: str | None = None
    dashboard_ids: list[int] = field(default_factory=list)


@dataclass
class Dashboard:
    id: int
    dashboard_title: str | None
    slug: str | None = None
    published: bool = True
    chart_ids: list[int] = field(default_factory=list)


@dataclass
class FakeStore:
    databases: dict[int, Database] = field(default_factory=dict)
    datasets: dict[int, Dataset] = field(default_factory=dict)
    charts: dict[int, Chart] = field(default_factory=dict)
    dashboards: dict[int, Dashboard] = field(default_factory=dict)
    hidden: set[str] = field(default_factory=set)

    def _visible(self, kind: str, items: dict[int, T], pk: int) -> T | None:
        if f"{kind}:{pk}" in self.hidden:
            return None
        return items.get(pk)

    def _many(self, kind: str, items: dict[int, T], ids: Iterable[int]) -> list[T]:
        found = (self._visible(kind, items, pk) for pk in sorted(set(ids)))
        return [item for item in found if item is not None]

    def get_database(self, pk: int) -> Database | None:
        return self._visible("database", self.databases, pk)

    def get_dataset(self, pk: int) -> Dataset | None:
        return self._visible("dataset", self.datasets, pk)

    def get_chart(self, pk: int) -> Chart | None:
        return self._visible("chart", self.charts, pk)

    def get_dashboard(self, id_or_slug: str) -> Dashboard | None:
        for dashboard in self.dashboards.values():
            if id_or_slug in (str(dashboard.id), dashboard.slug):
                return self._visible("dashboard", self.dashboards, dashboard.id)
        return None

    def databases_by_ids(self, ids: Iterable[int]) -> Sequence[Database]:
        return self._many("database", self.databases, ids)

    def datasets_by_ids(self, ids: Iterable[int]) -> Sequence[Dataset]:
        return self._many("dataset", self.datasets, ids)

    def charts_by_ids(self, ids: Iterable[int]) -> Sequence[Chart]:
        return self._many("chart", self.charts, ids)

    def dashboards_by_ids(self, ids: Iterable[int]) -> Sequence[Dashboard]:
        return self._many("dashboard", self.dashboards, ids)

    def charts_of_dataset(self, dataset_id: int) -> Sequence[Chart]:
        return self._many(
            "chart",
            self.charts,
            [
                c.id
                for c in self.charts.values()
                if c.datasource_id == dataset_id and c.datasource_type == "table"
            ],
        )

    def dashboard_ids_of_chart(self, chart: Chart) -> list[int]:
        return list(chart.dashboard_ids)

    def chart_ids_of_dashboard(self, dashboard: Dashboard) -> list[int]:
        return list(dashboard.chart_ids)

    def database_backend(self, database: Database) -> str | None:
        return database.backend


@pytest.fixture
def store() -> FakeStore:
    return FakeStore(
        databases={1: Database(1, "examples"), 2: Database(2, "warehouse")},
        datasets={
            10: Dataset(10, "orders", "public", 1),
            11: Dataset(11, "users", None, 2),
        },
        charts={
            100: Chart(100, "Revenue", 10, dashboard_ids=[1000, 1001]),
            # Shares a name with chart 100 on purpose.
            101: Chart(101, "Revenue", 10, dashboard_ids=[1000]),
            102: Chart(102, "Signups", 11, datasource_name="users"),
        },
        dashboards={
            1000: Dashboard(1000, "Sales", "sales", chart_ids=[100, 101, 102]),
            1001: Dashboard(1001, "Exec", chart_ids=[100]),
        },
    )


def keys(graph: dict[str, Any]) -> set[str]:
    return {node["key"] for node in graph["nodes"]}


def links(graph: dict[str, Any]) -> set[tuple[str, str]]:
    return {(link["source"], link["target"]) for link in graph["links"]}


def test_dataset_lineage(store: FakeStore) -> None:
    graph = LineageBuilder(store).for_dataset(10).to_dict()

    assert graph["root"] == "dataset:10"
    assert keys(graph) == {
        "database:1",
        "dataset:10",
        "chart:100",
        "chart:101",
        "dashboard:1000",
        "dashboard:1001",
    }
    assert links(graph) == {
        ("database:1", "dataset:10"),
        ("dataset:10", "chart:100"),
        ("dataset:10", "chart:101"),
        ("chart:100", "dashboard:1000"),
        ("chart:100", "dashboard:1001"),
        ("chart:101", "dashboard:1000"),
    }
    dataset = next(n for n in graph["nodes"] if n["key"] == "dataset:10")
    assert dataset["label"] == "public.orders"
    database = next(n for n in graph["nodes"] if n["key"] == "database:1")
    assert database["backend"] == "postgresql"


def test_charts_with_the_same_name_stay_separate(store: FakeStore) -> None:
    graph = LineageBuilder(store).for_dataset(10).to_dict()

    revenue = [n for n in graph["nodes"] if n["label"] == "Revenue"]
    assert sorted(n["key"] for n in revenue) == ["chart:100", "chart:101"]


def test_dataset_lineage_leaves_out_hidden_assets(store: FakeStore) -> None:
    store.hidden |= {"chart:101", "dashboard:1001", "database:1"}

    graph = LineageBuilder(store).for_dataset(10).to_dict()

    assert keys(graph) == {"dataset:10", "chart:100", "dashboard:1000"}
    assert links(graph) == {
        ("dataset:10", "chart:100"),
        ("chart:100", "dashboard:1000"),
    }


@pytest.mark.parametrize("pk", [10, 999])
def test_dataset_lineage_hidden_or_missing_root(store: FakeStore, pk: int) -> None:
    store.hidden.add("dataset:10")

    with pytest.raises(LineageNotFoundError):
        LineageBuilder(store).for_dataset(pk)


def test_chart_lineage(store: FakeStore) -> None:
    graph = LineageBuilder(store).for_chart(100).to_dict()

    assert graph["root"] == "chart:100"
    assert links(graph) == {
        ("database:1", "dataset:10"),
        ("dataset:10", "chart:100"),
        ("chart:100", "dashboard:1000"),
        ("chart:100", "dashboard:1001"),
    }


def test_chart_lineage_with_a_hidden_dataset(store: FakeStore) -> None:
    store.hidden.add("dataset:11")

    graph = LineageBuilder(store).for_chart(102).to_dict()

    dataset = next(n for n in graph["nodes"] if n["key"] == "dataset:11")
    # Only what the chart itself carries: no schema, table or database.
    assert dataset == {
        "key": "dataset:11",
        "type": "dataset",
        "id": 11,
        "label": "users",
        "restricted": True,
    }
    assert "database:2" not in keys(graph)


def test_chart_lineage_on_a_non_table_datasource(store: FakeStore) -> None:
    store.charts[103] = Chart(103, "Query chart", 5, datasource_type="query")

    graph = LineageBuilder(store).for_chart(103).to_dict()

    assert keys(graph) == {"chart:103"}
    assert graph["links"] == []


def test_chart_lineage_hidden_root(store: FakeStore) -> None:
    store.hidden.add("chart:100")

    with pytest.raises(LineageNotFoundError):
        LineageBuilder(store).for_chart(100)


@pytest.mark.parametrize("id_or_slug", ["1000", "sales"])
def test_dashboard_lineage(store: FakeStore, id_or_slug: str) -> None:
    graph = LineageBuilder(store).for_dashboard(id_or_slug).to_dict()

    assert graph["root"] == "dashboard:1000"
    assert links(graph) == {
        ("database:1", "dataset:10"),
        ("database:2", "dataset:11"),
        ("dataset:10", "chart:100"),
        ("dataset:10", "chart:101"),
        ("dataset:11", "chart:102"),
        ("chart:100", "dashboard:1000"),
        ("chart:101", "dashboard:1000"),
        ("chart:102", "dashboard:1000"),
    }


def test_dashboard_lineage_leaves_out_hidden_assets(store: FakeStore) -> None:
    store.hidden |= {"chart:101", "dataset:11", "database:1"}

    graph = LineageBuilder(store).for_dashboard("1000").to_dict()

    assert keys(graph) == {
        "dashboard:1000",
        "chart:100",
        "chart:102",
        "dataset:10",
        "dataset:11",
    }
    restricted = next(n for n in graph["nodes"] if n["key"] == "dataset:11")
    assert restricted["restricted"] is True
    assert "database:2" not in keys(graph)


def test_dashboard_lineage_hidden_root(store: FakeStore) -> None:
    store.hidden.add("dashboard:1000")

    with pytest.raises(LineageNotFoundError):
        LineageBuilder(store).for_dashboard("sales")
