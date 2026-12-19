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

import {
  assetPath,
  chartFromSearch,
  dashboardFromPath,
  lineageApiPath,
  lineagePath,
  nodeTarget,
  parseLineagePath,
} from './routes';
import type { LineageNode } from './types';

const ROOT = '/extensions/pages/apache-superset.lineage';

test('a lineage path round-trips through the parser', () => {
  const target = { type: 'dashboard' as const, id: 'sales kpis' };
  expect(lineagePath(target)).toBe(`${ROOT}/dashboard/sales%20kpis`);
  expect(parseLineagePath(lineagePath(target))).toEqual(target);
});

test('the parser rejects addresses that are not a lineage target', () => {
  expect(parseLineagePath(ROOT)).toBeUndefined();
  expect(parseLineagePath(`${ROOT}/database/1`)).toBeUndefined();
  expect(parseLineagePath(`${ROOT}/chart/abc`)).toBeUndefined();
  expect(parseLineagePath('/superset/dashboard/1/')).toBeUndefined();
});

test('dataset and chart ids must be numeric, dashboards may be slugs', () => {
  expect(parseLineagePath(`${ROOT}/chart/42`)).toEqual({
    type: 'chart',
    id: '42',
  });
  expect(parseLineagePath(`${ROOT}/dashboard/sales`)).toEqual({
    type: 'dashboard',
    id: 'sales',
  });
});

test('the dashboard is read from a dashboard address', () => {
  expect(dashboardFromPath('/superset/dashboard/12/')).toBe('12');
  expect(dashboardFromPath('/superset/dashboard/sales/')).toBe('sales');
  expect(dashboardFromPath('/explore/')).toBeUndefined();
});

test('the dashboard is read from the address without the /superset prefix', () => {
  expect(dashboardFromPath('/dashboard/12/')).toBe('12');
  expect(dashboardFromPath('/dashboard/sales')).toBe('sales');
  expect(dashboardFromPath('/dashboard/list/')).toBeUndefined();
  expect(dashboardFromPath('/other/dashboard/12/')).toBeUndefined();
});

test('a dashboard permalink is not mistaken for the slug "p"', () => {
  expect(dashboardFromPath('/superset/dashboard/p/AbC123xYz/')).toBeUndefined();
  expect(dashboardFromPath('/superset/dashboard/p/AbC123xYz')).toBeUndefined();
  // A dashboard whose slug really is "p" still resolves.
  expect(dashboardFromPath('/superset/dashboard/p/')).toBe('p');
  expect(dashboardFromPath('/superset/dashboard/p')).toBe('p');
  expect(dashboardFromPath('/dashboard/p/AbC123xYz/')).toBeUndefined();
  expect(dashboardFromPath('/dashboard/p/')).toBe('p');
  // Master then redirects a permalink to the dashboard's uuid, which the
  // backend resolves.
  expect(
    dashboardFromPath('/dashboard/02543e07-662c-46be-bb04-fe5afbe1a86c/'),
  ).toBe('02543e07-662c-46be-bb04-fe5afbe1a86c');
});

test('the chart is read from slice_id, and only when numeric', () => {
  expect(chartFromSearch('?form_data_key=abc&slice_id=7')).toBe('7');
  expect(chartFromSearch('?form_data_key=abc')).toBeUndefined();
  expect(chartFromSearch('?slice_id=x')).toBeUndefined();
});

test('the API path matches the backend routes', () => {
  expect(lineageApiPath({ type: 'chart', id: '7' })).toBe(
    '/extensions/apache-superset/lineage/chart/7',
  );
});

const node = (overrides: Partial<LineageNode>): LineageNode => ({
  key: 'chart:7',
  type: 'chart',
  id: 7,
  label: 'Revenue',
  ...overrides,
});

test('nodes open their own asset, except databases and restricted ones', () => {
  expect(assetPath(node({}))).toBe('/explore/?slice_id=7');
  expect(assetPath(node({ type: 'dashboard', id: 3 }))).toBe(
    '/superset/dashboard/3/',
  );
  expect(assetPath(node({ type: 'database' }))).toBeUndefined();
  expect(
    assetPath(node({ type: 'dataset', restricted: true })),
  ).toBeUndefined();
});

test('only datasets, charts and dashboards can be re-rooted on', () => {
  expect(nodeTarget(node({}))).toEqual({ type: 'chart', id: '7' });
  expect(nodeTarget(node({ type: 'database' }))).toBeUndefined();
  expect(
    nodeTarget(node({ type: 'dataset', restricted: true })),
  ).toBeUndefined();
});
