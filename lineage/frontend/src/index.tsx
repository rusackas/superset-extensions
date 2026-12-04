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

import { views } from '@apache-superset/core';
import LineagePage from './LineagePage';
import { DashboardMenuItem, ExploreHeaderButton, rowAction } from './actions';
import { EXTENSION_ID, PAGE_ID } from './routes';

// The page every entry point below leads to. It is guarded by the same
// permission as the backend endpoints, `can_read` on `Lineage`.
views.registerView(
  { id: PAGE_ID, name: 'Lineage' },
  views.PAGE_LOCATION,
  LineagePage,
  { classPermissionName: 'Lineage', methodPermissionName: 'read' },
);

(['dataset', 'chart', 'dashboard'] as const).forEach(type => {
  views.registerView<views.ListViewItemProps>(
    { id: `${EXTENSION_ID}.${type}RowAction`, name: 'View lineage' },
    `listView.${type}.actions`,
    rowAction(type),
  );
});

views.registerView(
  { id: `${EXTENSION_ID}.dashboardMenu`, name: 'View lineage' },
  'dashboard.headerActions',
  DashboardMenuItem,
);

views.registerView(
  { id: `${EXTENSION_ID}.exploreHeader`, name: 'Lineage' },
  'explore.header',
  ExploreHeaderButton,
);
