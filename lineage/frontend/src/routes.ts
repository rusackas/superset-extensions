/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import type { AssetType, LineageNode, LineageTarget } from './types';

export const EXTENSION_ID = 'apache-superset.lineage';
export const PAGE_ID = EXTENSION_ID;
export const PAGE_ROOT = `/extensions/pages/${PAGE_ID}`;

/** Where the backend's `@api` class is served, relative to the app root. */
export const API_ROOT = '/extensions/apache-superset/lineage';

const TARGET_TYPES: LineageTarget['type'][] = ['dataset', 'chart', 'dashboard'];

const isTargetType = (value: string): value is LineageTarget['type'] =>
  (TARGET_TYPES as string[]).includes(value);

/** The address of the lineage page for an asset. */
export const lineagePath = ({ type, id }: LineageTarget): string =>
  `${PAGE_ROOT}/${type}/${encodeURIComponent(id)}`;

/**
 * Reads the asset out of the lineage page's own address, as in
 * `/extensions/pages/apache-superset.lineage/chart/42`. Anything else is
 * `undefined`, which the page answers with its empty state.
 */
export const parseLineagePath = (
  pathname: string,
): LineageTarget | undefined => {
  if (!pathname.startsWith(PAGE_ROOT)) return undefined;
  const [type, id] = pathname
    .slice(PAGE_ROOT.length)
    .split('/')
    .filter(Boolean);
  if (!type || !id || !isTargetType(type)) return undefined;
  const decoded = decodeURIComponent(id);
  if (type !== 'dashboard' && !/^\d+$/.test(decoded)) return undefined;
  return { type, id: decoded };
};

/**
 * The dashboard a dashboard page shows, from `/dashboard/<id or slug>/`, or
 * the older `/superset/dashboard/<id or slug>/`, which still redirects there.
 * The dashboard namespace does not report it, so it is read from the address.
 *
 * A permalink, `/dashboard/p/<key>/`, names a saved state rather than the
 * dashboard, and the extension API offers no way to resolve it, so it
 * answers `undefined` instead of passing `p` along as a slug. So does
 * `/dashboard/list/`, which is the list of dashboards, not one of them.
 * (Master redirects a permalink on to `/dashboard/<uuid>/`, and the backend
 * takes a uuid as well as an id or slug.)
 */
export const dashboardFromPath = (pathname: string): string | undefined => {
  const match = /^(?:\/superset)?\/dashboard\/([^/]+)(?:\/([^/]+))?/.exec(
    pathname,
  );
  if (!match) return undefined;
  const [, idOrSlug, next] = match;
  if (idOrSlug === 'p' && next) return undefined;
  if (idOrSlug === 'list') return undefined;
  return idOrSlug;
};

/**
 * The saved chart Explore is showing, from `slice_id` in its query string.
 * An unsaved chart has none, and has no lineage to show either.
 */
export const chartFromSearch = (search: string): string | undefined => {
  const sliceId = new URLSearchParams(search).get('slice_id');
  return sliceId && /^\d+$/.test(sliceId) ? sliceId : undefined;
};

/** The URL of the API endpoint for an asset, relative to the app root. */
export const lineageApiPath = ({ type, id }: LineageTarget): string =>
  `${API_ROOT}/${type}/${encodeURIComponent(id)}`;

/** Where in Superset a node's own asset is opened, if anywhere. */
export const assetPath = (node: LineageNode): string | undefined => {
  if (node.restricted) return undefined;
  const paths: Record<AssetType, string | undefined> = {
    database: undefined,
    dataset: `/explore/?datasource_type=table&datasource_id=${node.id}`,
    chart: `/explore/?slice_id=${node.id}`,
    dashboard: `/superset/dashboard/${node.id}/`,
  };
  return paths[node.type];
};

/** A node's own lineage, for the types lineage can be drawn around. */
export const nodeTarget = (node: LineageNode): LineageTarget | undefined =>
  node.type === 'database' || node.restricted
    ? undefined
    : { type: node.type, id: String(node.id) };
