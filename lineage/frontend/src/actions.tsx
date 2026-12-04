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

import React from 'react';
import { ApartmentOutlined } from '@ant-design/icons';
import {
  components,
  navigation,
  translation,
  views,
} from '@apache-superset/core';
import { chartFromSearch, dashboardFromPath, lineagePath } from './routes';
import { useLocation } from './useLocation';
import type { LineageTarget } from './types';

const { t } = translation;

const open = (target: LineageTarget) =>
  navigation.navigateTo(lineagePath(target));

// A native button, so it is focusable and answers Enter and Space, without
// the browser's own button chrome.
const plainButton: React.CSSProperties = {
  background: 'none',
  border: 'none',
  padding: 0,
  color: 'inherit',
  font: 'inherit',
  cursor: 'pointer',
};

/** A row action in the dataset, chart or dashboard list. */
export const rowAction = (type: LineageTarget['type']) =>
  function LineageRowAction({ assetId, archived }: views.ListViewItemProps) {
    // An archived asset is not live, so there is nothing to trace.
    if (archived) return null;
    return (
      <components.Tooltip title={t('View lineage')} placement="bottom">
        <button
          type="button"
          aria-label={t('View lineage')}
          className="action-button"
          style={plainButton}
          onClick={() => open({ type, id: String(assetId) })}
        >
          <ApartmentOutlined style={{ fontSize: 18 }} />
        </button>
      </components.Tooltip>
    );
  };

/**
 * An entry in the dashboard's overflow menu. The location is documented as
 * passing no props, so the dashboard is read from the address.
 */
export function DashboardMenuItem() {
  const { pathname } = useLocation();
  const dashboard = dashboardFromPath(pathname);
  if (!dashboard) return null;
  return (
    <button
      type="button"
      style={{
        ...plainButton,
        display: 'block',
        width: '100%',
        textAlign: 'start',
      }}
      onClick={() => open({ type: 'dashboard', id: dashboard })}
    >
      {t('View lineage')}
    </button>
  );
}

/** A button beside the chart title in Explore, for a saved chart. */
export function ExploreHeaderButton() {
  const { search } = useLocation();
  const chart = chartFromSearch(search);
  if (!chart) return null;
  return (
    <components.Button
      buttonStyle="link"
      buttonSize="small"
      icon={<ApartmentOutlined />}
      onClick={() => open({ type: 'chart', id: chart })}
    >
      {t('Lineage')}
    </components.Button>
  );
}
