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
  label: {
    formatter: () => string;
    fontWeight?: 'bold';
    /** Set on a tall node of a stacked graph, to draw its label at its top. */
    position?: [string, number];
    offset?: [number, number];
    verticalAlign?: 'top';
    /** The widest the label is drawn before it is truncated. */
    width?: number;
  };
}

export interface SankeyOptions {
  /**
   * Lay a tall graph out top down instead of balancing it: every column
   * starts at the top, nodes with more links come first in their column, and
   * a node with several links has its label at its top rather than half way
   * down. The root, and what it hangs off, are then on the first screen.
   */
  stacked?: boolean;
}

/** A node with this many links in a stacked graph has its label at its top. */
export const TOP_LABEL_LINKS = 3;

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
  { stacked = false }: SankeyOptions = {},
): SankeyData {
  const degree = new Map<string, number>();
  graph.links.forEach(({ source, target }) => {
    degree.set(source, (degree.get(source) ?? 0) + 1);
    degree.set(target, (degree.get(target) ?? 0) + 1);
  });
  const linked = new Set(degree.keys());
  const ordered = stacked
    ? graph.nodes
        .map((node, index) => ({ node, index }))
        .sort(
          (a, b) =>
            (degree.get(b.node.key) ?? 0) - (degree.get(a.node.key) ?? 0) ||
            a.index - b.index,
        )
        .map(({ node }) => node)
    : graph.nodes;
  const usedDepths = [...new Set(graph.nodes.map(n => DEPTH[n.type]))].sort(
    (a, b) => a - b,
  );
  // ECharts lays out by depth index, so close the gaps a missing type leaves.
  const depthOf = (node: LineageNode) => usedDepths.indexOf(DEPTH[node.type]);

  const nodes = ordered.map((node): SankeyNodeDatum => {
    const isRoot = node.key === graph.root;
    const topLabel =
      stacked && (degree.get(node.key) ?? 0) >= TOP_LABEL_LINKS;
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
        ...(topLabel
          ? {
              position: ['100%', 0] as [string, number],
              offset: [8, 0] as [number, number],
              verticalAlign: 'top' as const,
            }
          : {}),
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
  /** How many nodes of each type the trimmed graph leaves out. */
  dropped: Record<AssetType, number>;
}

/**
 * Trims a graph to at most `max` nodes, sharing the room out between its
 * columns so that no column is dropped to make room for another.
 *
 * The smallest columns are filled first and the rest of the room is split
 * evenly, so a dataset's few dashboards are always kept while its hundreds
 * of charts are trimmed. Within a column, the root comes first, then nodes
 * nearer the root, then nodes with more links (a chart on a dashboard before
 * one on none), then the graph's own order. Only links between kept nodes
 * stay.
 */
export function capGraph(graph: LineageGraph, max = MAX_NODES): CappedGraph {
  const total = graph.nodes.length;
  const dropped = countByType({ root: graph.root, nodes: [], links: [] });
  if (total <= max) return { graph, total, dropped };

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

  // Breadth first from the root, following links either way.
  const distance = new Map<string, number>([[graph.root, 0]]);
  const queue = [graph.root];
  for (let i = 0; i < queue.length; i += 1) {
    const key = queue[i];
    (neighbours.get(key) ?? []).forEach(next => {
      if (!distance.has(next)) {
        distance.set(next, (distance.get(key) ?? 0) + 1);
        queue.push(next);
      }
    });
  }

  const order = new Map(graph.nodes.map((node, index) => [node.key, index]));
  const rank = (node: LineageNode) => [
    node.key === graph.root ? 0 : 1,
    distance.get(node.key) ?? Number.MAX_SAFE_INTEGER,
    -(neighbours.get(node.key)?.length ?? 0),
    order.get(node.key) ?? 0,
  ];
  const before = (a: LineageNode, b: LineageNode) => {
    const [ra, rb] = [rank(a), rank(b)];
    const i = ra.findIndex((value, index) => value !== rb[index]);
    return i < 0 ? 0 : ra[i] - rb[i];
  };

  const columns = new Map<AssetType, LineageNode[]>();
  graph.nodes.forEach(node => {
    const column = columns.get(node.type);
    if (column) column.push(node);
    else columns.set(node.type, [node]);
  });

  const kept = new Set<string>();
  let room = max;
  [...columns.entries()]
    .sort(([, a], [, b]) => a.length - b.length)
    .forEach(([type, nodes], index, all) => {
      const share = Math.floor(room / (all.length - index));
      const take = Math.min(nodes.length, share);
      [...nodes]
        .sort(before)
        .slice(0, take)
        .forEach(node => kept.add(node.key));
      dropped[type] = nodes.length - take;
      room -= take;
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
    dropped,
  };
}

/** The most nodes any one column of the Sankey holds, to size it by. */
export function tallestColumn(graph: LineageGraph): number {
  return Math.max(0, ...Object.values(countByType(graph)));
}

/** The widest a label may be drawn before it is cut short with an ellipsis. */
export const MAX_LABEL_WIDTH = 320;

/**
 * How much room to leave right of the graph for the labels of its last
 * column, which are drawn outside it: enough for the longest of them, up to
 * `MAX_LABEL_WIDTH`. Longer labels are truncated with an ellipsis rather
 * than cut off at the edge of the canvas; the tooltip has them in full.
 */
export function labelRoom(
  graph: LineageGraph,
  measure: (label: string) => number,
  max = MAX_LABEL_WIDTH,
): number {
  const last = Math.max(-1, ...graph.nodes.map(node => DEPTH[node.type]));
  const widths = graph.nodes
    .filter(node => DEPTH[node.type] === last)
    .map(node => measure(node.label));
  return Math.ceil(Math.min(max, Math.max(0, ...widths)));
}

/**
 * Where to scroll a box `viewport` tall so a node `top` from the top of the
 * graph and `height` tall is in view: centred when it fits, its top edge at
 * the top when it does not.
 */
export function scrollToShow(
  top: number,
  height: number,
  viewport: number,
): number {
  if (height >= viewport) return Math.max(0, top);
  return Math.max(0, Math.round(top + height / 2 - viewport / 2));
}

/**
 * Whether a dataset or dashboard has no charts, so its lineage is only the
 * upstream database (or nothing), and the page should say so rather than
 * draw a single band across the whole graph.
 */
export function hasNoCharts(graph: LineageGraph): boolean {
  const root = graph.nodes.find(node => node.key === graph.root);
  return (
    (root?.type === 'dataset' || root?.type === 'dashboard') &&
    !graph.nodes.some(node => node.type === 'chart')
  );
}
