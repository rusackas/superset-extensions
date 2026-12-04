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
Build lineage graphs across databases, datasets, charts and dashboards.

Nothing here talks to the host directly. Every object reaches the builder
through a :class:`LineageStore`, and the host-backed store
(:mod:`.store`) only ever returns objects that pass the host's own access
filters, so an object the current user cannot see is never put into a graph.

The graph is returned as nodes and links rather than one response shape per
asset type. Each node is keyed ``"<type>:<id>"``, so two assets that share a
display name stay two nodes.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

AssetType = Literal["database", "dataset", "chart", "dashboard"]

# The ``datasource_type`` charts carry when they are built on a dataset.
TABLE_DATASOURCE_TYPE = "table"


class LineageNotFoundError(Exception):
    """The root asset does not exist, or the current user cannot see it."""


class DatabaseLike(Protocol):
    id: int
    database_name: str | None


class DatasetLike(Protocol):
    id: int
    table_name: str | None
    schema: str | None
    database_id: int | None


class ChartLike(Protocol):
    id: int
    slice_name: str | None
    viz_type: str | None
    datasource_id: int | None
    datasource_type: str | None
    datasource_name: str | None


class DashboardLike(Protocol):
    id: int
    dashboard_title: str | None
    slug: str | None
    published: bool


class LineageStore(Protocol):
    """
    Where the builder gets its objects from.

    Every method returns only objects the current user is allowed to see:
    a lookup for something hidden answers ``None``, and a batch lookup leaves
    hidden objects out. The relationship methods (``*_ids_of``) return raw
    ids, which the builder always resolves through a filtered lookup before
    it uses them.
    """

    def get_database(self, pk: int) -> DatabaseLike | None: ...

    def get_dataset(self, pk: int) -> DatasetLike | None: ...

    def get_chart(self, pk: int) -> ChartLike | None: ...

    def get_dashboard(self, id_or_slug: str) -> DashboardLike | None: ...

    def databases_by_ids(self, ids: Iterable[int]) -> Sequence[DatabaseLike]: ...

    def datasets_by_ids(self, ids: Iterable[int]) -> Sequence[DatasetLike]: ...

    def charts_by_ids(self, ids: Iterable[int]) -> Sequence[ChartLike]: ...

    def dashboards_by_ids(self, ids: Iterable[int]) -> Sequence[DashboardLike]: ...

    def charts_of_dataset(self, dataset_id: int) -> Sequence[ChartLike]: ...

    def dashboard_ids_of_chart(self, chart: ChartLike) -> list[int]: ...

    def chart_ids_of_dashboard(self, dashboard: DashboardLike) -> list[int]: ...

    def database_backend(self, database: DatabaseLike) -> str | None: ...


@dataclass
class LineageGraph:
    root: str
    nodes: dict[str, dict[str, Any]] = field(default_factory=dict)
    links: set[tuple[str, str]] = field(default_factory=set)

    def add_node(
        self,
        asset_type: AssetType,
        pk: int,
        label: str,
        **meta: Any,
    ) -> str:
        key = node_key(asset_type, pk)
        self.nodes.setdefault(
            key,
            {"key": key, "type": asset_type, "id": pk, "label": label, **meta},
        )
        return key

    def add_link(self, source: str, target: str) -> None:
        self.links.add((source, target))

    def to_dict(self) -> dict[str, Any]:
        return {
            "root": self.root,
            "nodes": sorted(self.nodes.values(), key=lambda n: n["key"]),
            "links": [
                {"source": source, "target": target}
                for source, target in sorted(self.links)
            ],
        }


def node_key(asset_type: AssetType, pk: int) -> str:
    return f"{asset_type}:{pk}"


def _database_label(database: DatabaseLike) -> str:
    return database.database_name or f"Database {database.id}"


def _dataset_label(dataset: DatasetLike) -> str:
    name = dataset.table_name or f"Dataset {dataset.id}"
    return f"{dataset.schema}.{name}" if dataset.schema else name


def _chart_label(chart: ChartLike) -> str:
    return chart.slice_name or f"Chart {chart.id}"


def _dashboard_label(dashboard: DashboardLike) -> str:
    return dashboard.dashboard_title or f"Dashboard {dashboard.id}"


class LineageBuilder:
    def __init__(self, store: LineageStore) -> None:
        self.store = store

    # -- node helpers -----------------------------------------------------

    def _add_database(self, graph: LineageGraph, database: DatabaseLike) -> str:
        return graph.add_node(
            "database",
            database.id,
            _database_label(database),
            backend=self.store.database_backend(database),
        )

    def _add_dataset(self, graph: LineageGraph, dataset: DatasetLike) -> str:
        return graph.add_node(
            "dataset",
            dataset.id,
            _dataset_label(dataset),
            schema=dataset.schema,
            table_name=dataset.table_name,
        )

    def _add_restricted_dataset(
        self, graph: LineageGraph, dataset_id: int, chart: ChartLike
    ) -> str:
        # The chart is visible but its dataset is not. Keep a node so the
        # chart is not shown as having no source, but give it nothing beyond
        # what the chart itself already exposes: its id and recorded name.
        return graph.add_node(
            "dataset",
            dataset_id,
            chart.datasource_name or f"Dataset {dataset_id}",
            restricted=True,
        )

    def _add_chart(self, graph: LineageGraph, chart: ChartLike) -> str:
        return graph.add_node(
            "chart", chart.id, _chart_label(chart), viz_type=chart.viz_type
        )

    def _add_dashboard(self, graph: LineageGraph, dashboard: DashboardLike) -> str:
        return graph.add_node(
            "dashboard",
            dashboard.id,
            _dashboard_label(dashboard),
            slug=dashboard.slug,
            published=dashboard.published,
        )

    def _link_database(self, graph: LineageGraph, dataset: DatasetLike) -> None:
        if dataset.database_id is None:
            return
        if database := self.store.get_database(dataset.database_id):
            graph.add_link(
                self._add_database(graph, database),
                node_key("dataset", dataset.id),
            )

    def _link_dashboards(
        self, graph: LineageGraph, charts: Sequence[ChartLike]
    ) -> None:
        dashboard_ids_by_chart = {
            chart.id: self.store.dashboard_ids_of_chart(chart) for chart in charts
        }
        visible = {
            dashboard.id: dashboard
            for dashboard in self.store.dashboards_by_ids(
                {pk for ids in dashboard_ids_by_chart.values() for pk in ids}
            )
        }
        for chart in charts:
            for dashboard_id in dashboard_ids_by_chart[chart.id]:
                if dashboard := visible.get(dashboard_id):
                    graph.add_link(
                        node_key("chart", chart.id),
                        self._add_dashboard(graph, dashboard),
                    )

    # -- public entry points ----------------------------------------------

    def for_dataset(self, pk: int) -> LineageGraph:
        """Database -> dataset -> charts -> dashboards."""
        dataset = self.store.get_dataset(pk)
        if dataset is None:
            raise LineageNotFoundError()

        graph = LineageGraph(root=node_key("dataset", dataset.id))
        dataset_key = self._add_dataset(graph, dataset)
        self._link_database(graph, dataset)

        charts = self.store.charts_of_dataset(dataset.id)
        for chart in charts:
            graph.add_link(dataset_key, self._add_chart(graph, chart))
        self._link_dashboards(graph, charts)
        return graph

    def for_chart(self, pk: int) -> LineageGraph:
        """Database -> dataset -> chart -> dashboards."""
        chart = self.store.get_chart(pk)
        if chart is None:
            raise LineageNotFoundError()

        graph = LineageGraph(root=node_key("chart", chart.id))
        chart_key = self._add_chart(graph, chart)

        if (
            chart.datasource_type == TABLE_DATASOURCE_TYPE
            and chart.datasource_id is not None
        ):
            dataset_id = chart.datasource_id
            if dataset := self.store.get_dataset(dataset_id):
                graph.add_link(self._add_dataset(graph, dataset), chart_key)
                self._link_database(graph, dataset)
            else:
                graph.add_link(
                    self._add_restricted_dataset(graph, dataset_id, chart), chart_key
                )

        self._link_dashboards(graph, [chart])
        return graph

    def for_dashboard(self, id_or_slug: str) -> LineageGraph:
        """Databases -> datasets -> charts -> dashboard."""
        dashboard = self.store.get_dashboard(id_or_slug)
        if dashboard is None:
            raise LineageNotFoundError()

        graph = LineageGraph(root=node_key("dashboard", dashboard.id))
        dashboard_key = self._add_dashboard(graph, dashboard)

        charts = self.store.charts_by_ids(self.store.chart_ids_of_dashboard(dashboard))
        dataset_ids = {
            chart.datasource_id
            for chart in charts
            if chart.datasource_type == TABLE_DATASOURCE_TYPE
            and chart.datasource_id is not None
        }
        datasets = {
            dataset.id: dataset for dataset in self.store.datasets_by_ids(dataset_ids)
        }
        databases = {
            database.id: database
            for database in self.store.databases_by_ids(
                {d.database_id for d in datasets.values() if d.database_id is not None}
            )
        }

        for chart in charts:
            chart_key = self._add_chart(graph, chart)
            graph.add_link(chart_key, dashboard_key)
            dataset_id = chart.datasource_id
            if chart.datasource_type != TABLE_DATASOURCE_TYPE or dataset_id is None:
                continue
            if dataset := datasets.get(dataset_id):
                dataset_key = self._add_dataset(graph, dataset)
                if dataset.database_id is not None and (
                    database := databases.get(dataset.database_id)
                ):
                    graph.add_link(self._add_database(graph, database), dataset_key)
            else:
                dataset_key = self._add_restricted_dataset(graph, dataset_id, chart)
            graph.add_link(dataset_key, chart_key)

        return graph
