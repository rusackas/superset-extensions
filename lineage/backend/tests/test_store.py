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
"""Unit tests for the host-backed store, with the host DAOs replaced."""

from __future__ import annotations

from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest
from apache_superset.lineage.lineage import LineageBuilder
from apache_superset.lineage.store import DaoLineageStore
from sqlalchemy import Column, ForeignKey, Integer, String, Table, create_engine, event
from sqlalchemy.orm import Session, declarative_base, relationship
from superset_core.common import daos, models


@pytest.mark.parametrize(
    ("id_or_slug", "expected"),
    [("42", {"id": 42}), ("sales", {"slug": "sales"})],
)
def test_get_dashboard_by_id_or_slug(
    monkeypatch: pytest.MonkeyPatch, id_or_slug: str, expected: dict[str, Any]
) -> None:
    dao = MagicMock()
    monkeypatch.setattr(daos, "DashboardDAO", dao)

    DaoLineageStore().get_dashboard(id_or_slug)

    dao.find_one_or_none.assert_called_once_with(**expected)


def test_batch_lookup_of_nothing_does_not_query(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dao = MagicMock()
    monkeypatch.setattr(daos, "ChartDAO", dao)

    assert DaoLineageStore().charts_by_ids([]) == []
    dao.query.assert_not_called()


Base = declarative_base()

dashboard_slices = Table(
    "dashboard_slices",
    Base.metadata,
    Column("dashboard_id", ForeignKey("dashboards.id"), primary_key=True),
    Column("slice_id", ForeignKey("slices.id"), primary_key=True),
)


class FakeDatabase(Base):
    __tablename__ = "dbs"
    id = Column(Integer, primary_key=True)
    database_name = Column(String)
    backend = None


class FakeDataset(Base):
    __tablename__ = "tables"
    id = Column(Integer, primary_key=True)
    table_name = Column(String)
    schema = Column(String)
    database_id = Column(ForeignKey("dbs.id"))


class FakeChart(Base):
    __tablename__ = "slices"
    id = Column(Integer, primary_key=True)
    slice_name = Column(String)
    viz_type = Column(String)
    datasource_id = Column(Integer)
    datasource_type = Column(String)
    datasource_name = Column(String)


class FakeDashboard(Base):
    __tablename__ = "dashboards"
    id = Column(Integer, primary_key=True)
    dashboard_title = Column(String)
    slug = Column(String)
    published = Column(Integer, default=1)
    # As in the host, ``Slice.dashboards`` is a lazy backref.
    slices = relationship(FakeChart, secondary=dashboard_slices, backref="dashboards")


class FilteredDAO:
    """Stands in for a host DAO, whose base filter hides some rows."""

    def __init__(self, model_cls: Any, session: Session, hidden: set[int]) -> None:
        self.model_cls = model_cls
        self.session = session
        self.hidden = hidden

    def _filter(self, query: Any) -> Any:
        return query.filter(self.model_cls.id.notin_(self.hidden))

    def query(self, query: Any) -> list[Any]:
        return self._filter(query).all()

    def find_one_or_none(self, **filter_by: Any) -> Any:
        return (
            self._filter(self.session.query(self.model_cls))
            .filter_by(**filter_by)
            .one_or_none()
        )


@pytest.fixture
def session(monkeypatch: pytest.MonkeyPatch) -> Iterator[Session]:
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        monkeypatch.setattr(models, "get_session", lambda: session)
        for model, attr, hidden in [
            (FakeDatabase, "DatabaseDAO", set()),
            (FakeDataset, "DatasetDAO", set()),
            (FakeChart, "ChartDAO", {2}),
            (FakeDashboard, "DashboardDAO", {1}),
        ]:
            monkeypatch.setattr(daos, attr, FilteredDAO(model, session, hidden))
        yield session


def _seed(session: Session, charts: int) -> None:
    session.add(FakeDatabase(id=1, database_name="warehouse"))
    session.add(FakeDataset(id=1, table_name="orders", database_id=1))
    dashboards = [FakeDashboard(id=pk, dashboard_title=f"D{pk}") for pk in (1, 2, 3)]
    session.add_all(dashboards)
    for pk in range(1, charts + 1):
        chart = FakeChart(
            id=pk, slice_name=f"C{pk}", datasource_id=1, datasource_type="table"
        )
        chart.dashboards = dashboards
        session.add(chart)
    session.commit()
    session.expunge_all()


def _count_queries(session: Session) -> list[str]:
    statements: list[str] = []
    event.listen(
        session.get_bind(),
        "before_cursor_execute",
        lambda *args: statements.append(args[2]),
    )
    return statements


@pytest.mark.parametrize("charts", [3, 30])
def test_dataset_lineage_queries_do_not_grow_with_its_charts(
    session: Session, charts: int
) -> None:
    _seed(session, charts)
    statements = _count_queries(session)

    graph = LineageBuilder(DaoLineageStore()).for_dataset(1).to_dict()

    # dataset, database, charts, the charts' dashboard ids, dashboards.
    assert len(statements) == 5
    keys = {node["key"] for node in graph["nodes"]}
    # The filtered DAOs still decide what is shown: chart 2 and dashboard 1
    # are hidden, even though chart 2 is linked to every dashboard.
    assert "chart:2" not in keys
    assert "dashboard:1" not in keys
    assert {"dashboard:2", "dashboard:3", "chart:1", "chart:3"} <= keys
    assert len([k for k in keys if k.startswith("chart:")]) == charts - 1


def test_relationship_ids() -> None:
    store = DaoLineageStore()
    chart = SimpleNamespace(dashboards=[SimpleNamespace(id=1), SimpleNamespace(id=2)])
    dashboard = SimpleNamespace(slices=[SimpleNamespace(id=5)])

    assert store.dashboard_ids_of_chart(chart) == [1, 2]
    assert store.chart_ids_of_dashboard(dashboard) == [5]
    assert store.dashboard_ids_of_chart(SimpleNamespace()) == []


def test_database_backend_survives_a_bad_uri() -> None:
    class Broken:
        @property
        def backend(self) -> str:
            raise ValueError("bad uri")

    assert DaoLineageStore().database_backend(Broken()) is None
