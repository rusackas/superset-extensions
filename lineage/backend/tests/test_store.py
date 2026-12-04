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

from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest
from apache_superset.lineage.store import DaoLineageStore
from superset_core.common import daos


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


def test_charts_of_dataset_go_through_the_filtered_dao(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dao = MagicMock()
    monkeypatch.setattr(daos, "ChartDAO", dao)

    DaoLineageStore().charts_of_dataset(7)

    dao.filter_by.assert_called_once_with(datasource_id=7, datasource_type="table")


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
