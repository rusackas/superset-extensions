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

import { authentication, navigation } from '@apache-superset/core';
import { lineageApiPath } from './routes';
import type { LineageGraph, LineageTarget } from './types';

export class LineageRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Fetches the lineage graph of an asset as the signed-in user. */
export async function fetchLineage(
  target: LineageTarget,
  signal?: AbortSignal,
): Promise<LineageGraph> {
  const csrfToken = await authentication.getCSRFToken();
  const response = await fetch(
    `${navigation.getApplicationRoot()}${lineageApiPath(target)}`,
    {
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(csrfToken ? { 'X-CSRFToken': csrfToken } : {}),
      },
      signal,
    },
  );
  if (!response.ok) {
    throw new LineageRequestError(response.statusText, response.status);
  }
  const body = (await response.json()) as { result: LineageGraph };
  return body.result;
}
