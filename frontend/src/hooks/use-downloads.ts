import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { QUERY_KEYS } from '@/lib/constants'
import {
  DownloadInfo,
  GlobalStats,
  AddDownloadRequest,
  BatchDownloadRequest,
  BatchDownloadResponse,
  BulkDownloadsRequest,
  BulkDownloadsResponse,
  ClearStoppedRequest,
  ClearStoppedResponse,
  MoveRequest,
  DownloadHistoryItem,
} from '@/types/downloads'

export function useDownloads() {
  return useQuery<DownloadInfo[]>({
    queryKey: QUERY_KEYS.DOWNLOADS,
    queryFn: async () => {
      const { data } = await api.get<DownloadInfo[]>('/downloads')
      return data
    },
    refetchInterval: 2000,
  })
}

export function useActiveDownloads() {
  return useQuery<DownloadInfo[]>({
    queryKey: ['downloads', 'active'],
    queryFn: async () => {
      const { data } = await api.get<DownloadInfo[]>('/downloads/active')
      return data
    },
    refetchInterval: 2000,
  })
}

export function useDownloadStats(options?: {
  enabled?: boolean
  refetchInterval?: number | false
}) {
  return useQuery<GlobalStats>({
    queryKey: QUERY_KEYS.DOWNLOAD_STATS,
    queryFn: async () => {
      const { data } = await api.get<GlobalStats>('/downloads/stats')
      return data
    },
    enabled: options?.enabled ?? true,
    refetchInterval: options?.refetchInterval ?? 2000,
  })
}

export function useDownloadHistory() {
  return useQuery<DownloadHistoryItem[]>({
    queryKey: QUERY_KEYS.DOWNLOAD_HISTORY,
    queryFn: async () => {
      const { data } = await api.get<DownloadHistoryItem[]>('/downloads/history')
      return data
    },
  })
}

export function useAddDownload() {
  const queryClient = useQueryClient()
  return useMutation<any, Error, AddDownloadRequest>({
    mutationFn: async (payload) => {
      const { data } = await api.post('/downloads', payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_STATS })
    },
  })
}

export function usePauseDownload() {
  const queryClient = useQueryClient()
  return useMutation<any, Error, string>({
    mutationFn: async (gid) => {
      const { data } = await api.post(`/downloads/${gid}/pause`)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
    },
  })
}

export function useResumeDownload() {
  const queryClient = useQueryClient()
  return useMutation<any, Error, string>({
    mutationFn: async (gid) => {
      const { data } = await api.post(`/downloads/${gid}/resume`)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
    },
  })
}

export function useRemoveDownload() {
  const queryClient = useQueryClient()
  return useMutation<
    { status: string; gid: string; deleted_files?: number },
    Error,
    { gid: string; deleteFiles?: boolean }
  >({
    mutationFn: async ({ gid, deleteFiles = false }) => {
      const { data } = await api.delete(`/downloads/${gid}`, {
        params: deleteFiles ? { delete_files: true } : undefined,
      })
      return data
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_STATS })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_HISTORY })
      if (variables.deleteFiles) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FILES })
      }
    },
  })
}

export function useMoveDownload() {
  const queryClient = useQueryClient()
  return useMutation<any, Error, MoveRequest>({
    mutationFn: async (req) => {
      const { data } = await api.post(`/downloads/${req.gid}/move`, req)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
    },
  })
}

export function usePauseAll() {
  const queryClient = useQueryClient()
  return useMutation<any, Error, void>({
    mutationFn: async () => {
      const { data } = await api.post('/downloads/pause-all')
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
    },
  })
}

export function useResumeAll() {
  const queryClient = useQueryClient()
  return useMutation<any, Error, void>({
    mutationFn: async () => {
      const { data } = await api.post('/downloads/resume-all')
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
    },
  })
}

export function useAddBatchDownloads() {
  const queryClient = useQueryClient()
  return useMutation<BatchDownloadResponse, Error, BatchDownloadRequest>({
    mutationFn: async (payload) => {
      const { data } = await api.post<BatchDownloadResponse>('/downloads/batch', payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_STATS })
      queryClient.invalidateQueries({ queryKey: ['downloads', 'active'] })
    },
  })
}

export function useBulkDownloadsAction() {
  const queryClient = useQueryClient()
  return useMutation<BulkDownloadsResponse, Error, BulkDownloadsRequest>({
    mutationFn: async (payload) => {
      const { data } = await api.post<BulkDownloadsResponse>('/downloads/bulk', payload)
      return data
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_STATS })
      if (variables.action === 'pause' || variables.action === 'resume') {
        queryClient.invalidateQueries({ queryKey: ['downloads', 'active'] })
      } else if (variables.action === 'remove') {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_HISTORY })
        if (variables.delete_files) {
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FILES })
        }
      } else if (variables.action === 'move') {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FILES })
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FOLDER_LIST })
        queryClient.invalidateQueries({ queryKey: ['downloads', 'detail'] })
      }
    },
  })
}

export function useClearStoppedDownloads() {
  const queryClient = useQueryClient()
  return useMutation<ClearStoppedResponse, Error, ClearStoppedRequest | undefined>({
    mutationFn: async (payload) => {
      const { data } = await api.post<ClearStoppedResponse>('/downloads/stopped/clear', payload ?? {})
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_STATS })
    },
  })
}
