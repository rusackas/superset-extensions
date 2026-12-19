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
  capGraph,
  countByType,
  hasNoCharts,
  labelRoom,
  scrollToShow,
  tallestColumn,
  toSankeyData,
  type Palette,
} from './sankey';
import type { LineageGraph, LineageNode } from './types';

const palette: Palette = {
  database: 'db',
  dataset: 'ds',
  chart: 'ch',
  dashboard: 'da',
  muted: 'mu',
  text: 'tx',
  surface: 'su',
  border: 'bo',
};

const graph: LineageGraph = {
  root: 'dataset:10',
  nodes: [
    { key: 'dataset:10', type: 'dataset', id: 10, label: 'orders' },
    { key: 'chart:1', type: 'chart', id: 1, label: 'Revenue' },
    { key: 'chart:2', type: 'chart', id: 2, label: 'Revenue' },
    {
      key: 'dataset:11',
      type: 'dataset',
      id: 11,
      label: 'hidden',
      restricted: true,
    },
  ],
  links: [
    { source: 'dataset:10', target: 'chart:1' },
    { source: 'dataset:10', target: 'chart:2' },
  ],
};

test('nodes are named by key, so equal labels stay separate', () => {
  const { nodes } = toSankeyData(graph, palette);
  const revenue = nodes.filter(n => n.label.formatter() === 'Revenue');
  expect(revenue.map(n => n.name)).toEqual(['chart:1', 'chart:2']);
});

test('depths close the gap left by types the graph does not have', () => {
  const { nodes, depths } = toSankeyData(graph, palette);
  expect(depths).toBe(2);
  expect(nodes.find(n => n.name === 'dataset:10')?.depth).toBe(0);
  expect(nodes.find(n => n.name === 'chart:1')?.depth).toBe(1);
});

test('the root is outlined and bold, restricted nodes are muted', () => {
  const { nodes } = toSankeyData(graph, palette);
  const root = nodes.find(n => n.name === 'dataset:10');
  expect(root?.itemStyle).toEqual({
    color: 'ds',
    borderColor: 'tx',
    borderWidth: 2,
  });
  expect(root?.label.fontWeight).toBe('bold');
  expect(nodes.find(n => n.name === 'dataset:11')?.itemStyle.color).toBe('mu');
});

test('only unlinked nodes get a value of their own', () => {
  const { nodes, links } = toSankeyData(graph, palette);
  expect(nodes.find(n => n.name === 'dataset:11')?.value).toBe(1);
  expect(nodes.find(n => n.name === 'chart:1')?.value).toBeUndefined();
  expect(links.every(l => l.value === 1)).toBe(true);
});

test('a stacked graph puts better-linked nodes first and labels tall ones at the top', () => {
  const hub: LineageGraph = {
    root: 'dataset:1',
    nodes: [
      { key: 'dataset:1', type: 'dataset', id: 1, label: 'orders' },
      chartNode(1),
      chartNode(2),
      chartNode(3),
      { key: 'dashboard:1', type: 'dashboard', id: 1, label: 'Sales' },
    ],
    links: [
      { source: 'dataset:1', target: 'chart:1' },
      { source: 'dataset:1', target: 'chart:2' },
      { source: 'dataset:1', target: 'chart:3' },
      { source: 'chart:3', target: 'dashboard:1' },
    ],
  };

  const stacked = toSankeyData(hub, palette, { stacked: true }).nodes;
  const charts = stacked.filter(n => n.name.startsWith('chart:'));
  // The chart on a dashboard comes first; the rest keep their order.
  expect(charts.map(n => n.name)).toEqual(['chart:3', 'chart:1', 'chart:2']);
  const root = stacked.find(n => n.name === 'dataset:1');
  expect(root?.label.verticalAlign).toBe('top');
  expect(stacked.find(n => n.name === 'chart:1')?.label.verticalAlign).toBe(
    undefined,
  );

  // Not stacked, the graph's order and centred labels are kept.
  const balanced = toSankeyData(hub, palette).nodes;
  expect(balanced.map(n => n.name)).toEqual(hub.nodes.map(n => n.key));
  expect(balanced.every(n => n.label.verticalAlign === undefined)).toBe(true);
});

test('countByType counts every type', () => {
  expect(countByType(graph)).toEqual({
    database: 0,
    dataset: 2,
    chart: 2,
    dashboard: 0,
  });
});

test('labels with braces are drawn as written, not read as a template', () => {
  const braced: LineageGraph = {
    root: 'chart:1',
    nodes: [{ key: 'chart:1', type: 'chart', id: 1, label: 'Sales {b} {a|x}' }],
    links: [],
  };
  const [node] = toSankeyData(braced, palette).nodes;
  expect(typeof node.label.formatter).toBe('function');
  expect(node.label.formatter()).toBe('Sales {b} {a|x}');
});

const chartNode = (id: number): LineageNode => ({
  key: `chart:${id}`,
  type: 'chart',
  id,
  label: `Chart ${id}`,
});

/** A dataset with `charts` charts, each on its own dashboard. */
const wideGraph = (charts: number): LineageGraph => {
  const ids = Array.from({ length: charts }, (_, i) => i + 1);
  return {
    root: 'dataset:1',
    nodes: [
      { key: 'database:1', type: 'database', id: 1, label: 'warehouse' },
      { key: 'dataset:1', type: 'dataset', id: 1, label: 'orders' },
      ...ids.map(chartNode),
      ...ids.map((id): LineageNode => ({
        key: `dashboard:${id}`,
        type: 'dashboard',
        id,
        label: `Dashboard ${id}`,
      })),
    ],
    links: [
      { source: 'database:1', target: 'dataset:1' },
      ...ids.map(id => ({ source: 'dataset:1', target: `chart:${id}` })),
      ...ids.map(id => ({ source: `chart:${id}`, target: `dashboard:${id}` })),
    ],
  };
};

test('a graph within the cap is returned as it is', () => {
  const small = wideGraph(3);
  expect(capGraph(small, 150)).toEqual({
    graph: small,
    total: 8,
    dropped: { database: 0, dataset: 0, chart: 0, dashboard: 0 },
  });
});

test('a graph over the cap shares the room out between its columns', () => {
  const { graph: capped, total, dropped } = capGraph(wideGraph(100), 50);
  expect(total).toBe(202);
  expect(capped.nodes).toHaveLength(50);
  const kept = new Set(capped.nodes.map(n => n.key));
  expect(kept.has('dataset:1')).toBe(true);
  expect(kept.has('database:1')).toBe(true);
  // The two large columns split what is left, rather than the charts
  // crowding out every dashboard.
  expect(countByType(capped)).toEqual({
    database: 1,
    dataset: 1,
    chart: 24,
    dashboard: 24,
  });
  expect(dropped).toEqual({ database: 0, dataset: 0, chart: 76, dashboard: 76 });
  // Only links between kept nodes remain.
  expect(
    capped.links.every(l => kept.has(l.source) && kept.has(l.target)),
  ).toBe(true);
  expect(capped.links).toHaveLength(49);
});

test('a dataset with many charts keeps its few dashboards and their charts', () => {
  // 188 charts on one dataset, of which only the last two are on dashboards.
  const ids = Array.from({ length: 188 }, (_, i) => i + 1);
  const big: LineageGraph = {
    root: 'dataset:1',
    nodes: [
      { key: 'database:1', type: 'database', id: 1, label: 'warehouse' },
      { key: 'dataset:1', type: 'dataset', id: 1, label: 'orders' },
      ...ids.map(chartNode),
      { key: 'dashboard:1', type: 'dashboard', id: 1, label: 'Sales' },
      { key: 'dashboard:2', type: 'dashboard', id: 2, label: 'Ops' },
    ],
    links: [
      { source: 'database:1', target: 'dataset:1' },
      ...ids.map(id => ({ source: 'dataset:1', target: `chart:${id}` })),
      { source: 'chart:187', target: 'dashboard:1' },
      { source: 'chart:188', target: 'dashboard:2' },
    ],
  };

  const { graph: capped, total, dropped } = capGraph(big, 150);

  expect(total).toBe(192);
  expect(capped.nodes).toHaveLength(150);
  const kept = new Set(capped.nodes.map(n => n.key));
  expect(kept.has('dashboard:1')).toBe(true);
  expect(kept.has('dashboard:2')).toBe(true);
  // The charts on a dashboard come before the ones on none.
  expect(kept.has('chart:187')).toBe(true);
  expect(kept.has('chart:188')).toBe(true);
  expect(capped.links).toContainEqual({
    source: 'chart:187',
    target: 'dashboard:1',
  });
  expect(dropped).toEqual({ database: 0, dataset: 0, chart: 42, dashboard: 0 });
});

test('the tallest column sizes the chart', () => {
  expect(tallestColumn(wideGraph(7))).toBe(7);
  expect(tallestColumn({ root: 'x', nodes: [], links: [] })).toBe(0);
});

test('the labels of the last column get room for the longest of them', () => {
  const measure = (label: string) => label.length * 7;
  // The dashboards are the last column; the dataset's long name does not
  // count, since its label is drawn inside the graph.
  expect(labelRoom(wideGraph(2), measure)).toBe('Dashboard 1'.length * 7);
  const long: LineageGraph = {
    root: 'chart:1',
    nodes: [{ ...chartNode(1), label: 'x'.repeat(200) }],
    links: [],
  };
  expect(labelRoom(long, measure)).toBe(320);
  expect(labelRoom({ root: 'x', nodes: [], links: [] }, measure)).toBe(0);
});

test('the focus node is scrolled into the middle of the view', () => {
  // A node half way down a tall graph is centred.
  expect(scrollToShow(2000, 40, 600)).toBe(1720);
  // One near the top needs no scrolling.
  expect(scrollToShow(100, 40, 600)).toBe(0);
  // One taller than the view shows its top edge.
  expect(scrollToShow(500, 900, 600)).toBe(500);
});

test('a dataset or dashboard without charts is reported as such', () => {
  const lonely: LineageGraph = {
    root: 'dataset:1',
    nodes: [
      { key: 'database:1', type: 'database', id: 1, label: 'warehouse' },
      { key: 'dataset:1', type: 'dataset', id: 1, label: 'orders' },
    ],
    links: [{ source: 'database:1', target: 'dataset:1' }],
  };
  expect(hasNoCharts(lonely)).toBe(true);
  expect(
    hasNoCharts({
      root: 'dashboard:1',
      nodes: [{ key: 'dashboard:1', type: 'dashboard', id: 1, label: 'D' }],
      links: [],
    }),
  ).toBe(true);
  expect(hasNoCharts(wideGraph(1))).toBe(false);
  // A chart always has itself.
  expect(
    hasNoCharts({ root: 'chart:1', nodes: [chartNode(1)], links: [] }),
  ).toBe(false);
});
