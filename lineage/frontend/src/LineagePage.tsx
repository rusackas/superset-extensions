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

import React, { useEffect, useMemo, useState } from 'react';
import { Empty, Space, Spin, Typography } from 'antd';
import {
  components,
  navigation,
  theme,
  translation,
} from '@apache-superset/core';
import { fetchLineage, LineageRequestError } from './api';
import LineageGraphView from './LineageGraph';
import { assetPath, lineagePath, nodeTarget, parseLineagePath } from './routes';
import {
  capGraph,
  countByType,
  hasNoCharts,
  tallestColumn,
  type Palette,
} from './sankey';
import { useLocation } from './useLocation';
import type { AssetType, LineageGraph, LineageNode } from './types';

const { t } = translation;

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; graph: LineageGraph };

/** A finished request, tagged with the target it was for. */
type Result = Exclude<State, { status: 'loading' }> & { for: string };

const TYPE_PLURALS: Record<AssetType, () => string> = {
  database: () => t('Databases'),
  dataset: () => t('Datasets'),
  chart: () => t('Charts'),
  dashboard: () => t('Dashboards'),
};

function usePalette(): Palette {
  const tokens = theme.useTheme();
  return useMemo(
    () => ({
      database: tokens.colorInfo,
      dataset: tokens.colorPrimary,
      chart: tokens.colorSuccess,
      dashboard: tokens.colorWarning,
      muted: tokens.colorTextQuaternary,
      text: tokens.colorText,
      surface: tokens.colorBgElevated,
      border: tokens.colorBorderSecondary,
    }),
    [tokens],
  );
}

/**
 * How many of each type are drawn. A type the cap trimmed reads "drawn of
 * all", so the legend never counts nodes that are not on the page.
 */
function Legend({
  graph,
  dropped,
  palette,
}: {
  graph: LineageGraph;
  dropped: Record<AssetType, number>;
  palette: Palette;
}) {
  const counts = countByType(graph);
  return (
    <Space size="large" wrap>
      {(Object.keys(counts) as AssetType[])
        .filter(type => counts[type] > 0)
        .map(type => (
          <Space key={type} size="small">
            <span
              aria-hidden
              style={{
                display: 'inline-block',
                width: 10,
                height: 10,
                borderRadius: 2,
                background: palette[type],
              }}
            />
            <Typography.Text>
              {TYPE_PLURALS[type]()}:{' '}
              {dropped[type] > 0
                ? t('%s of %s', counts[type], counts[type] + dropped[type])
                : counts[type]}
            </Typography.Text>
          </Space>
        ))}
    </Space>
  );
}

/**
 * The lineage page, at `/extensions/pages/apache-superset.lineage/<type>/<id>`.
 *
 * Clicking a node redraws the graph around it; clicking the node the graph is
 * drawn around opens that asset.
 */
export default function LineagePage() {
  const { pathname } = useLocation();
  const target = useMemo(() => parseLineagePath(pathname), [pathname]);
  const palette = usePalette();
  const tokens = theme.useTheme();
  const targetKey = target ? `${target.type}:${target.id}` : undefined;
  const [result, setResult] = useState<Result>();
  // Anything not yet answered for the current target is still loading.
  const state: State =
    result && result.for === targetKey ? result : { status: 'loading' };

  useEffect(() => {
    if (!target || !targetKey) return undefined;
    const controller = new AbortController();
    fetchLineage(target, controller.signal)
      .then(graph => setResult({ status: 'ready', graph, for: targetKey }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          error instanceof LineageRequestError && error.status === 404
            ? t('This asset does not exist, or you do not have access to it.')
            : t('The lineage could not be loaded.');
        setResult({ status: 'error', message, for: targetKey });
      });
    return () => controller.abort();
  }, [target, targetKey]);

  const onNodeClick = (node: LineageNode) => {
    if (state.status !== 'ready') return;
    const path =
      node.key === state.graph.root
        ? assetPath(node)
        : (() => {
            const next = nodeTarget(node);
            return next ? lineagePath(next) : undefined;
          })();
    if (path) navigation.navigateTo(path);
  };

  if (!target) {
    return (
      <Empty
        style={{ marginTop: 64 }}
        description={t(
          'Open lineage from the actions of a dataset, chart or dashboard.',
        )}
      />
    );
  }

  const root =
    state.status === 'ready'
      ? state.graph.nodes.find(node => node.key === state.graph.root)
      : undefined;
  // A large graph is trimmed, column by column; the legend counts what is
  // drawn, and the note below says what was left out.
  const capped = state.status === 'ready' ? capGraph(state.graph) : undefined;

  return (
    <div style={{ padding: 24 }}>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Typography.Title level={4} style={{ margin: 0 }}>
          {root ? t('Lineage of %s', root.label) : t('Lineage')}
        </Typography.Title>
        {state.status === 'loading' && <Spin />}
        {state.status === 'error' && (
          <components.Alert type="error" message={state.message} />
        )}
        {state.status === 'ready' && capped && (
          <>
            <Legend
              graph={capped.graph}
              dropped={capped.dropped}
              palette={palette}
            />
            <Typography.Text type="secondary">
              {t(
                'Click a node to see its lineage. Click the outlined node to open it.',
              )}
            </Typography.Text>
            {capped.graph.nodes.length < capped.total && (
              <components.Alert
                type="info"
                message={t(
                  'Showing %s of %s nodes. Not drawn: %s.',
                  capped.graph.nodes.length,
                  capped.total,
                  (Object.keys(capped.dropped) as AssetType[])
                    .filter(type => capped.dropped[type] > 0)
                    .map(
                      type =>
                        `${TYPE_PLURALS[type]()} (${capped.dropped[type]})`,
                    )
                    .join(', '),
                )}
              />
            )}
            {hasNoCharts(state.graph) && (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  root?.type === 'dashboard'
                    ? t('This dashboard has no charts yet.')
                    : t('No charts use this dataset yet.')
                }
              />
            )}
            <LineageGraphView
              graph={capped.graph}
              palette={palette}
              // Sized to the tallest column, so every node keeps room for
              // its label however many there are. Without charts there is
              // only the upstream chain, which needs little room.
              height={
                hasNoCharts(state.graph)
                  ? tokens.controlHeight * 3
                  : Math.max(
                      tokens.controlHeight * 10,
                      tallestColumn(capped.graph) * tokens.controlHeight,
                    )
              }
              // A taller graph scrolls inside the page rather than pushing
              // the outlined node a few screens down.
              maxHeight={`max(${tokens.controlHeight * 10}px, 75vh)`}
              onNodeClick={onNodeClick}
            />
          </>
        )}
      </Space>
    </div>
  );
}
