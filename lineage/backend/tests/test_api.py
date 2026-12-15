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
"""Unit tests for the REST endpoints, outside a running Superset."""

from __future__ import annotations

import importlib
import inspect
import sys
from collections.abc import Iterator
from types import ModuleType
from unittest.mock import MagicMock

import pytest
from superset_core.rest_api import decorators

MODULE = "apache_superset.lineage.api"


@pytest.fixture
def api_module(monkeypatch: pytest.MonkeyPatch) -> Iterator[ModuleType]:
    # ``@api`` is only usable once the host has set it up; here it is a no-op.
    monkeypatch.setattr(decorators, "api", lambda **_: lambda cls: cls)
    monkeypatch.delitem(sys.modules, MODULE, raising=False)
    yield importlib.import_module(MODULE)
    sys.modules.pop(MODULE, None)


def _call(api_module: ModuleType, endpoint: str, pk: str) -> MagicMock:
    """Calls an endpoint's own code, past FAB's auth decorators."""
    view = object.__new__(api_module.LineageRestApi)
    view.response_404 = MagicMock(name="response_404")  # type: ignore[method-assign]
    view._lineage = MagicMock(name="_lineage")  # type: ignore[method-assign]
    inspect.unwrap(getattr(api_module.LineageRestApi, endpoint))(view, pk)
    return view


@pytest.mark.parametrize("endpoint", ["dataset", "chart"])
@pytest.mark.parametrize("pk", ["abc", "1.5", "-1", "1e3", ""])
def test_a_non_numeric_id_gets_the_json_404(
    api_module: ModuleType, endpoint: str, pk: str
) -> None:
    view = _call(api_module, endpoint, pk)

    view.response_404.assert_called_once_with()
    view._lineage.assert_not_called()


@pytest.mark.parametrize(
    ("endpoint", "method"), [("dataset", "for_dataset"), ("chart", "for_chart")]
)
def test_a_numeric_id_is_passed_on_as_an_int(
    api_module: ModuleType, endpoint: str, method: str
) -> None:
    view = _call(api_module, endpoint, "17")

    view.response_404.assert_not_called()
    (build,) = view._lineage.call_args.args
    builder = MagicMock()
    build(builder)
    getattr(builder, method).assert_called_once_with(17)


def test_the_routes_accept_any_id(api_module: ModuleType) -> None:
    # ``<int:pk>`` would let Flask answer a non-numeric id with its HTML 404
    # before the endpoint, and its JSON 404, is ever reached.
    for endpoint in ("dataset", "chart"):
        routes = getattr(api_module.LineageRestApi, endpoint)._urls
        assert [url for url, _ in routes] == [f"/{endpoint}/<pk>"]
