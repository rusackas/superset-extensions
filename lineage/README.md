<!--
Licensed to the Apache Software Foundation (ASF) under one
or more contributor license agreements.  See the NOTICE file
distributed with this work for additional information
regarding copyright ownership.  The ASF licenses this file
to you under the Apache License, Version 2.0 (the
"License"); you may not use this file except in compliance
with the License.  You may obtain a copy of the License at

  http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing,
software distributed under the License is distributed on an
"AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
KIND, either express or implied.  See the License for the
specific language governing permissions and limitations
under the License.
-->

# Lineage extension

Shows how databases, datasets, charts and dashboards depend on one another,
drawn as a Sankey diagram, for any dataset, chart or dashboard.

It is a Superset extension (`apache-superset.lineage`), not part of core: it
uses only the extension contribution points and the DAOs that
`apache-superset-core` exposes.

## What it adds

**Backend**: one `@api` class, served under
`/extensions/apache-superset/lineage/`:

| Endpoint | Graph |
| --- | --- |
| `GET dataset/<id>` | database → dataset → charts → dashboards |
| `GET chart/<id>` | database → dataset → chart → dashboards |
| `GET dashboard/<id, slug or uuid>` | databases → datasets → charts → dashboard |

Each one returns `{"result": {"root", "nodes", "links"}}`. A node is keyed
`"<type>:<id>"`, so two assets with the same name are always two nodes.

Every asset in a graph is fetched through the host's DAOs, which apply the
same access filters as Superset's own list views. Anything the current user
cannot see in the dataset, chart or dashboard list is left out of the graph.
A root asset the user cannot see answers `404`, the same as one that does not
exist. One exception: when a visible chart's dataset is hidden, the dataset is
kept as a `restricted` node carrying only the id and name the chart already
records, so the chart does not look as if it has no source.

The endpoints need `can_read` on `Lineage`. Admin gets it when the extension
registers; grant it to other roles in **Settings → List Roles**.

**Frontend**:

- A page at `/extensions/pages/apache-superset.lineage/<type>/<id>`, guarded
  by the same permission. Clicking a node redraws the graph around it, and
  clicking the outlined root node opens that asset.
- A **View lineage** action in each row of the dataset, chart and dashboard
  lists.
- **View lineage** in the dashboard's `...` menu.
- A **Lineage** button beside the chart title in Explore, for saved charts.

## Requirements

Superset built from `master` at or after
[apache/superset#46130](https://github.com/apache/superset/pull/46130)
(merged 2026-12-03). The extension uses the `navigation` namespace, the page
location ([#45522](https://github.com/apache/superset/pull/45522)) and the
list-row, dashboard-menu and Explore-header view locations
([#46176](https://github.com/apache/superset/pull/46176)), none of which are
in a Superset release yet (7.0 was cut before them). It will need the first
release that includes them.

## Building

The published `@apache-superset/core` on npm (`0.1.0`) predates the
`navigation` namespace and the page location, so the frontend builds against
the `superset-core` package of a Superset checkout instead. `package.json`
expects that checkout to sit next to this repository:

```
some-dir/
├── superset/               # git clone https://github.com/apache/superset.git
└── superset-extensions/    # this repository
```

Build the package there first:

```bash
cd ../superset/superset-frontend && npm ci
cd packages/superset-core && npm run build
```

If your Superset checkout lives elsewhere, point the dependency at it before
installing:

```bash
cd frontend
npm pkg set "devDependencies.@apache-superset/core=file:/path/to/superset/superset-frontend/packages/superset-core"
```

Once a release of `@apache-superset/core` with the `navigation` namespace is
on npm, the dependency can switch to that version and this step goes away.
The backend already works with `apache-superset-core` 0.1.0 from PyPI.

Then, from this directory:

```bash
pip install apache-superset-extensions-cli
(cd frontend && npm install)
superset-extensions validate
superset-extensions bundle                   # builds and writes lineage-0.1.0.supx
```

## Installing

Enable extensions and point Superset at the bundle in `superset_config.py`:

```python
FEATURE_FLAGS = {"ENABLE_EXTENSIONS": True}
EXTENSIONS_PATH = "/path/to/a/directory/holding/the/supx"
```

For development, load it from source instead and rebuild on change:

```python
LOCAL_EXTENSIONS = ["/path/to/superset-extensions/lineage"]
```

```bash
superset-extensions dev
```

## Testing

```bash
# backend
cd backend && pip install apache-superset-core pytest && pytest

# frontend
cd frontend && npm test && npm run type
```

## Known limits

- The dataset editor has no extension location, so the lineage tab the core
  pull request added there is replaced by the list-row action.
- The dashboard's `...` menu and Explore do not tell an extension which asset
  they show, so those entries read it from the address
  (`/dashboard/<id, slug or uuid>/`, with or without the older `/superset`
  prefix, and `?slice_id=`). An unsaved chart has no `slice_id` and gets no
  button.
- The relationships between charts and dashboards are not part of the public
  models. They are read from the host models' `slices` and `dashboards`
  attributes, and every id read that way is looked up again through a
  filtered DAO before it is used.
- Charts on a dashboard are filtered by the chart access filter, so a viewer
  who reaches a chart only through the dashboard's own roles may not see it
  in the graph.
- ECharts is bundled with the extension (about 450 KB), since the host does
  not share it with extensions.
