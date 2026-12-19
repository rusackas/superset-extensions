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
The host-backed :class:`~.lineage.LineageStore`.

Every lookup goes through the DAOs ``apache-superset-core`` exposes, whose
host implementations apply the same base filters as the host's own list
views (``DatasourceFilter``, ``ChartFilter``, ``DashboardAccessFilter``,
``DatabaseFilter``). That is what keeps the graph to assets the current user
can see.

The relationships between charts and dashboards are not part of the public
models, so they are read from the host model attributes (``slices`` and
``dashboards``) at runtime. The ids read that way are only ever used to look
objects up again through a filtered DAO.

Single objects are looked up with ``find_by_id``, which filters on the
model's own id column. ``find_one_or_none(id=...)`` does not: it applies
``filter_by`` after the base filter, and when that filter joins another
table (``DatasourceFilter`` joins the database for a user who is not an
admin), ``id`` is read as that table's column, which finds the wrong row.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import Any
from uuid import UUID

from sqlalchemy.orm import selectinload
from superset_core.common import daos, models

from .lineage import TABLE_DATASOURCE_TYPE


def _by_ids(dao: Any, ids: Iterable[int]) -> list[Any]:
    ids = sorted(set(ids))
    if not ids:
        return []
    model = dao.model_cls
    query = models.get_session().query(model).filter(model.id.in_(ids))
    return list(dao.query(query))


def _is_uuid(value: str) -> bool:
    try:
        UUID(value)
    except ValueError:
        return False
    return True


def _find_by_id(dao: Any, pk: int) -> Any:
    return dao.find_by_id(pk)


class DaoLineageStore:
    # ``find_by_id`` is on every host DAO, though not yet declared by the
    # abstract ones in ``superset_core``, hence the ``_find_by_id`` helper.
    def get_database(self, pk: int) -> Any:
        return _find_by_id(daos.DatabaseDAO, pk)

    def get_dataset(self, pk: int) -> Any:
        return _find_by_id(daos.DatasetDAO, pk)

    def get_chart(self, pk: int) -> Any:
        return _find_by_id(daos.ChartDAO, pk)

    def get_dashboard(self, id_or_slug: str) -> Any:
        if id_or_slug.isdigit():
            return _find_by_id(daos.DashboardDAO, int(id_or_slug))
        if _is_uuid(id_or_slug):
            # Opening a permalink lands on ``/dashboard/<uuid>/``.
            return daos.DashboardDAO.find_by_id(id_or_slug, id_column="uuid")
        return daos.DashboardDAO.find_one_or_none(slug=id_or_slug)

    def databases_by_ids(self, ids: Iterable[int]) -> Sequence[Any]:
        return _by_ids(daos.DatabaseDAO, ids)

    def datasets_by_ids(self, ids: Iterable[int]) -> Sequence[Any]:
        return _by_ids(daos.DatasetDAO, ids)

    def charts_by_ids(self, ids: Iterable[int]) -> Sequence[Any]:
        return _by_ids(daos.ChartDAO, ids)

    def dashboards_by_ids(self, ids: Iterable[int]) -> Sequence[Any]:
        return _by_ids(daos.DashboardDAO, ids)

    def charts_of_dataset(self, dataset_id: int) -> Sequence[Any]:
        # The charts' dashboard ids are loaded up front, in one more query,
        # since the builder reads them for every chart and ``dashboards`` is
        # otherwise loaded lazily, one query per chart. Only the ids are
        # loaded; the dashboards themselves are looked up again through the
        # filtered ``DashboardDAO``.
        chart = daos.ChartDAO.model_cls
        dashboard = daos.DashboardDAO.model_cls
        query = (
            models.get_session()
            .query(chart)
            .filter(
                chart.datasource_id == dataset_id,
                chart.datasource_type == TABLE_DATASOURCE_TYPE,
            )
            .options(selectinload(chart.dashboards).load_only(dashboard.id))
        )
        return daos.ChartDAO.query(query)

    def dashboard_ids_of_chart(self, chart: Any) -> list[int]:
        return [dashboard.id for dashboard in getattr(chart, "dashboards", [])]

    def chart_ids_of_dashboard(self, dashboard: Any) -> list[int]:
        return [chart.id for chart in getattr(dashboard, "slices", [])]

    def database_backend(self, database: Any) -> str | None:
        try:
            return getattr(database, "backend", None)
        except Exception:  # noqa: BLE001  # an unparsable URI must not 500
            return None
