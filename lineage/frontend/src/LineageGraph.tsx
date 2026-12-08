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
import { toSankeyData, type Palette } from './sankey';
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

export interface LineageGraphViewProps {
  graph: LineageGraph;
  palette: Palette;
  height: number;
  onNodeClick: (node: LineageNode) => void;
}

/** Draws a lineage graph as a Sankey diagram. */
export default function LineageGraphView({
  graph,
  palette,
  height,
  onNodeClick,
}: LineageGraphViewProps) {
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
    const { nodes, links } = toSankeyData(graph, palette);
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
            layoutIterations: 32,
            emphasis: { focus: 'adjacency' },
            label: { color: palette.text },
            lineStyle: { color: 'gradient', opacity: 0.3 },
            left: 24,
            right: 160,
            top: 16,
            bottom: 16,
          },
        ],
      },
      { notMerge: true },
    );
    instance.off('click');
    instance.on('click', params => {
      if (params.dataType !== 'node') return;
      const node = byKey.get(params.name);
      if (node) clickHandler.current(node);
    });
  }, [graph, palette]);

  return <div ref={container} style={{ width: '100%', height }} />;
}
