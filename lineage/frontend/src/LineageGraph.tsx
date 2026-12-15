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

import React, { useEffect, useRef } from 'react';
import { use as registerEcharts, init, type ECharts } from 'echarts/core';
import { SankeyChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { translation } from '@apache-superset/core';
import {
  labelRoom,
  MAX_LABEL_WIDTH,
  scrollToShow,
  tallestColumn,
  toSankeyData,
  type Palette,
} from './sankey';
import type { LineageGraph, LineageNode } from './types';

registerEcharts([SankeyChart, TooltipComponent, CanvasRenderer]);

const { t } = translation;

const TYPE_LABELS: Record<LineageNode['type'], () => string> = {
  database: () => t('Database'),
  dataset: () => t('Dataset'),
  chart: () => t('Chart'),
  dashboard: () => t('Dashboard'),
};

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    char =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ] as string,
  );

export function describeNode(node: LineageNode): string {
  const details = [
    node.backend,
    node.viz_type,
    node.type === 'dashboard' && node.published === false ? t('Draft') : null,
    node.restricted ? t('You do not have access to this dataset') : null,
  ].filter(Boolean) as string[];
  return [
    `<b>${escapeHtml(node.label)}</b>`,
    escapeHtml(TYPE_LABELS[node.type]()),
    ...details.map(escapeHtml),
  ].join('<br/>');
}

/** The graph's margins inside its canvas. */
const MARGIN = { left: 24, top: 16, bottom: 16 };
/** Between a node and its label. */
const LABEL_GAP = 8;
const FONT_SIZE = 12;
/** The most nodes in a column a graph is balanced with, rather than stacked. */
const STACK_ABOVE = 12;

let measureContext: CanvasRenderingContext2D | null | undefined;

/** The drawn width of a label, near enough to size the margin by. */
function measureLabel(label: string): number {
  if (measureContext === undefined) {
    measureContext = document.createElement('canvas').getContext('2d');
    if (measureContext) measureContext.font = `${FONT_SIZE}px sans-serif`;
  }
  // With some slack, since the canvas's sans-serif is not quite the
  // theme's font.
  return measureContext
    ? measureContext.measureText(label).width * 1.15
    : label.length * FONT_SIZE * 0.65;
}

/**
 * The laid-out position of a series' node, from ECharts' model. That is not
 * part of its typed API, so anything unexpected answers `undefined`.
 */
function nodeLayout(
  instance: ECharts,
  index: number,
): { y: number; dy: number } | undefined {
  try {
    const layout = (
      instance as unknown as {
        getModel(): {
          getSeriesByIndex(i: number): {
            getData(): { getItemLayout(i: number): unknown };
          };
        };
      }
    )
      .getModel()
      .getSeriesByIndex(0)
      .getData()
      .getItemLayout(index) as { y?: unknown; dy?: unknown } | undefined;
    return typeof layout?.y === 'number' && typeof layout.dy === 'number'
      ? { y: layout.y, dy: layout.dy }
      : undefined;
  } catch {
    return undefined;
  }
}

export interface LineageGraphViewProps {
  graph: LineageGraph;
  palette: Palette;
  /** The height of the whole graph. */
  height: number;
  /**
   * The most the graph takes up on the page, as a CSS length. A taller graph
   * scrolls inside it, starting with the outlined node in view.
   */
  maxHeight: string;
  onNodeClick: (node: LineageNode) => void;
}

/** Draws a lineage graph as a Sankey diagram. */
export default function LineageGraphView({
  graph,
  palette,
  height,
  maxHeight,
  onNodeClick,
}: LineageGraphViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts>();
  const clickHandler = useRef(onNodeClick);
  useEffect(() => {
    clickHandler.current = onNodeClick;
  }, [onNodeClick]);

  useEffect(() => {
    if (!container.current) return undefined;
    const instance = init(container.current);
    chart.current = instance;
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = undefined;
    };
  }, []);

  useEffect(() => {
    const instance = chart.current;
    if (!instance) return;
    const byKey = new Map(graph.nodes.map(node => [node.key, node]));
    // A graph too tall to balance on one screen is stacked top down, so its
    // root and upstream nodes start at the top instead of half way down.
    const stacked = tallestColumn(graph) > STACK_ABOVE;
    const sankey = toSankeyData(graph, palette, { stacked });
    const room = labelRoom(graph, measureLabel);
    // Only the last column's labels sit in the right margin, so only they
    // are held to its width; the others have the room between columns.
    const nodes = sankey.nodes.map(node =>
      node.depth === sankey.depths - 1
        ? { ...node, label: { ...node.label, width: room } }
        : node,
    );
    const { links } = sankey;
    instance.setOption(
      {
        tooltip: {
          trigger: 'item',
          backgroundColor: palette.surface,
          borderColor: palette.border,
          textStyle: { color: palette.text },
          formatter: (params: { dataType?: string; name?: string }) => {
            const node =
              params.dataType === 'node' && params.name
                ? byKey.get(params.name)
                : undefined;
            return node ? describeNode(node) : '';
          },
        },
        series: [
          {
            type: 'sankey',
            data: nodes,
            links,
            nodeAlign: 'justify',
            layoutIterations: stacked ? 0 : 32,
            emphasis: { focus: 'adjacency' },
            label: {
              color: palette.text,
              fontSize: FONT_SIZE,
              distance: LABEL_GAP,
              width: MAX_LABEL_WIDTH,
              overflow: 'truncate',
            },
            lineStyle: { color: 'gradient', opacity: 0.3 },
            ...MARGIN,
            right: room + LABEL_GAP * 2,
          },
        ],
      },
      { notMerge: true },
    );
    // Start a tall graph with the outlined node in view, rather than at the
    // top of whichever column happens to be longest.
    const box = scroller.current;
    const root = nodeLayout(
      instance,
      nodes.findIndex(node => node.name === graph.root),
    );
    if (box && root) {
      box.scrollTop = scrollToShow(
        MARGIN.top + root.y,
        root.dy,
        box.clientHeight,
      );
    }
    instance.off('click');
    instance.on('click', params => {
      if (params.dataType !== 'node') return;
      const node = byKey.get(params.name);
      if (node) clickHandler.current(node);
    });
  }, [graph, palette]);

  return (
    <div ref={scroller} style={{ maxHeight, overflowY: 'auto' }}>
      <div ref={container} style={{ width: '100%', height }} />
    </div>
  );
}
