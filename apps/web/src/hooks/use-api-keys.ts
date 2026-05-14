'use client';

import { useState, useCallback } from 'react';
import { apiClient } from '@/lib/api-client';
import { useApiCall } from './use-api-call';

export function useApiKeys() {
  return useApiCall(() => apiClient.getApiKeys(), { idempotent: true });
}

export function useCreateApiKey() {
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const create = useCallback(async (input: { name: string; description?: string; scope: string; expiresInDays?: number | null }) => {
    setCreating(true);
    try {
      const result = await apiClient.createApiKey(input);
      setCreatedKey(result.key);
      return result;
    } finally {
      setCreating(false);
    }
  }, []);

  const clearKey = useCallback(() => setCreatedKey(null), []);

  return { create, creating, createdKey, clearKey };
}

export function useRevokeApiKey() {
  const [revoking, setRevoking] = useState(false);

  const revoke = useCallback(async (id: string) => {
    setRevoking(true);
    try {
      return await apiClient.revokeApiKey(id);
    } finally {
      setRevoking(false);
    }
  }, []);

  return { revoke, revoking };
}

export function useRotateApiKey() {
  const [rotatedKey, setRotatedKey] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);

  const rotate = useCallback(async (id: string) => {
    setRotating(true);
    try {
      const result = await apiClient.rotateApiKey(id);
      setRotatedKey(result.newKey);
      return result;
    } finally {
      setRotating(false);
    }
  }, []);

  const clearKey = useCallback(() => setRotatedKey(null), []);

  return { rotate, rotating, rotatedKey, clearKey };
}
