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

import { countByType, toSankeyData, type Palette } from './sankey';
import type { LineageGraph } from './types';

const palette: Palette = {
  database: 'db',
  dataset: 'ds',
  chart: 'ch',
  dashboard: 'da',
  muted: 'mu',
  text: 'tx',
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
  const revenue = nodes.filter(n => n.label.formatter === 'Revenue');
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

test('countByType counts every type', () => {
  expect(countByType(graph)).toEqual({
    database: 0,
    dataset: 2,
    chart: 2,
    dashboard: 0,
  });
});
