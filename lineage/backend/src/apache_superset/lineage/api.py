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
"""REST endpoints for the lineage extension."""

from __future__ import annotations

from collections.abc import Callable

from flask import Response
from flask_appbuilder.api import expose, permission_name, protect, safe
from superset_core.rest_api.api import RestApi
from superset_core.rest_api.decorators import api

from .lineage import LineageBuilder, LineageGraph, LineageNotFoundError
from .store import DaoLineageStore


@api(
    id="lineage_api",
    name="Lineage API",
    description="Lineage across databases, datasets, charts and dashboards",
)
class LineageRestApi(RestApi):
    """
    Served at ``/extensions/apache-superset/lineage/``.

    Each endpoint returns ``{"result": {"root", "nodes", "links"}}``. The
    root asset answers 404 both when it does not exist and when the current
    user cannot see it, so the endpoint does not reveal which.
    """

    openapi_spec_tag = "Lineage"
    # Set explicitly: it defaults to the class name, and the frontend page
    # names this permission, so renaming the class would close the page.
    class_permission_name = "Lineage"

    def _lineage(self, build: Callable[[LineageBuilder], LineageGraph]) -> Response:
        try:
            graph = build(LineageBuilder(DaoLineageStore()))
        except LineageNotFoundError:
            return self.response_404()
        return self.response(200, result=graph.to_dict())

    def _lineage_by_pk(
        self, pk: str, build: Callable[[LineageBuilder, int], LineageGraph]
    ) -> Response:
        # The route takes any string, not ``<int:pk>``, so an id that is not
        # a number gets this API's JSON 404 rather than the app's HTML one.
        if not pk.isdecimal():
            return self.response_404()
        return self._lineage(lambda builder: build(builder, int(pk)))

    @expose("/dataset/<pk>", methods=("GET",))
    @protect()
    @safe
    @permission_name("read")
    def dataset(self, pk: str) -> Response:
        """Lineage of a dataset: its database, charts and their dashboards.
        ---
        get:
          summary: Lineage of a dataset
          parameters:
          - in: path
            name: pk
            schema:
              type: integer
          responses:
            200:
              description: The lineage graph
            401:
              $ref: '#/components/responses/401'
            404:
              $ref: '#/components/responses/404'
        """
        return self._lineage_by_pk(pk, lambda builder, pk: builder.for_dataset(pk))

    @expose("/chart/<pk>", methods=("GET",))
    @protect()
    @safe
    @permission_name("read")
    def chart(self, pk: str) -> Response:
        """Lineage of a chart: its dataset and database, and its dashboards.
        ---
        get:
          summary: Lineage of a chart
          parameters:
          - in: path
            name: pk
            schema:
              type: integer
          responses:
            200:
              description: The lineage graph
            401:
              $ref: '#/components/responses/401'
            404:
              $ref: '#/components/responses/404'
        """
        return self._lineage_by_pk(pk, lambda builder, pk: builder.for_chart(pk))

    @expose("/dashboard/<id_or_slug>", methods=("GET",))
    @protect()
    @safe
    @permission_name("read")
    def dashboard(self, id_or_slug: str) -> Response:
        """Lineage of a dashboard: its charts, their datasets and databases.
        ---
        get:
          summary: Lineage of a dashboard
          parameters:
          - in: path
            name: id_or_slug
            schema:
              type: string
          responses:
            200:
              description: The lineage graph
            401:
              $ref: '#/components/responses/401'
            404:
              $ref: '#/components/responses/404'
        """
        return self._lineage(lambda builder: builder.for_dashboard(id_or_slug))
