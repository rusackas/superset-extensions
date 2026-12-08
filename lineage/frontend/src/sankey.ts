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
  /** The tooltip's background and border, so it follows a dark theme. */
  surface: string;
  border: string;
};

/** The most nodes the page draws before it trims the graph. */
export const MAX_NODES = 150;

export interface SankeyNodeDatum {
  /** The node's key, which is what ECharts identifies nodes by. */
  name: string;
  depth: number;
  value?: number;
  itemStyle: { color: string; borderColor?: string; borderWidth?: number };
  /**
   * A function rather than a string: ECharts reads `{...}` in a string
   * formatter as a template, so a label containing braces would be mangled.
   */
  label: { formatter: () => string; fontWeight?: 'bold' };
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
        formatter: () => node.label,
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

export interface CappedGraph {
  graph: LineageGraph;
  /** How many nodes the full graph has. */
  total: number;
}

/**
 * Trims a graph to at most `max` nodes, keeping those nearest the root.
 *
 * Nodes are taken breadth first from the root, following links either way,
 * so what is kept stays connected to it; any node the walk does not reach is
 * taken last, in the graph's own order. Only links between kept nodes stay.
 */
export function capGraph(graph: LineageGraph, max = MAX_NODES): CappedGraph {
  const total = graph.nodes.length;
  if (total <= max) return { graph, total };

  const neighbours = new Map<string, string[]>();
  const connect = (from: string, to: string) => {
    const list = neighbours.get(from);
    if (list) list.push(to);
    else neighbours.set(from, [to]);
  };
  graph.links.forEach(({ source, target }) => {
    connect(source, target);
    connect(target, source);
  });

  const kept = new Set<string>();
  const queue = [graph.root];
  for (let i = 0; i < queue.length && kept.size < max; i += 1) {
    const key = queue[i];
    if (!kept.has(key)) {
      kept.add(key);
      (neighbours.get(key) ?? []).forEach(next => {
        if (!kept.has(next)) queue.push(next);
      });
    }
  }
  graph.nodes.forEach(node => {
    if (kept.size < max) kept.add(node.key);
  });

  return {
    graph: {
      root: graph.root,
      nodes: graph.nodes.filter(node => kept.has(node.key)),
      links: graph.links.filter(
        link => kept.has(link.source) && kept.has(link.target),
      ),
    },
    total,
  };
}

/** The most nodes any one column of the Sankey holds, to size it by. */
export function tallestColumn(graph: LineageGraph): number {
  return Math.max(0, ...Object.values(countByType(graph)));
}
