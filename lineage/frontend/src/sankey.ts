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

import type { AssetType, LineageGraph, LineageNode } from './types';

/** Left to right, upstream to downstream. */
export const DEPTH: Record<AssetType, number> = {
  database: 0,
  dataset: 1,
  chart: 2,
  dashboard: 3,
};

export type Palette = Record<AssetType, string> & {
  text: string;
  /** The colour of a node the user cannot open. */
  muted: string;
};

export interface SankeyNodeDatum {
  /** The node's key, which is what ECharts identifies nodes by. */
  name: string;
  depth: number;
  value?: number;
  itemStyle: { color: string; borderColor?: string; borderWidth?: number };
  label: { formatter: string; fontWeight?: 'bold' };
}

export interface SankeyLinkDatum {
  source: string;
  target: string;
  value: number;
}

export interface SankeyData {
  nodes: SankeyNodeDatum[];
  links: SankeyLinkDatum[];
  /** How many columns the graph spans, so empty ones can be collapsed. */
  depths: number;
}

/**
 * Turns a lineage graph into Sankey nodes and links.
 *
 * Nodes are named by their key rather than their label, so assets that share
 * a name stay apart; the label is only what is drawn. Every link carries the
 * same weight, so a node's height says how many things it connects.
 */
export function toSankeyData(
  graph: LineageGraph,
  palette: Palette,
): SankeyData {
  const linked = new Set(graph.links.flatMap(l => [l.source, l.target]));
  const usedDepths = [...new Set(graph.nodes.map(n => DEPTH[n.type]))].sort(
    (a, b) => a - b,
  );
  // ECharts lays out by depth index, so close the gaps a missing type leaves.
  const depthOf = (node: LineageNode) => usedDepths.indexOf(DEPTH[node.type]);

  const nodes = graph.nodes.map((node): SankeyNodeDatum => {
    const isRoot = node.key === graph.root;
    return {
      name: node.key,
      depth: depthOf(node),
      // A node with no links has no flow to size it by.
      ...(linked.has(node.key) ? {} : { value: 1 }),
      itemStyle: {
        color: node.restricted ? palette.muted : palette[node.type],
        ...(isRoot ? { borderColor: palette.text, borderWidth: 2 } : {}),
      },
      label: {
        formatter: node.label,
        ...(isRoot ? { fontWeight: 'bold' as const } : {}),
      },
    };
  });

  const links = graph.links.map(link => ({ ...link, value: 1 }));
  return { nodes, links, depths: usedDepths.length };
}

/** Counts of each asset type in a graph, for the legend. */
export function countByType(graph: LineageGraph): Record<AssetType, number> {
  const counts: Record<AssetType, number> = {
    database: 0,
    dataset: 0,
    chart: 0,
    dashboard: 0,
  };
  graph.nodes.forEach(node => {
    counts[node.type] += 1;
  });
  return counts;
}
