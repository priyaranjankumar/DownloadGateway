import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { QUERY_KEYS } from '@/lib/constants'
import { FileEntry, RenameRequest, MoveFileRequest, CreateDirRequest, DirGroup } from '@/types/files'

export function useFiles(path: string = '', root?: string) {
  return useQuery<FileEntry[]>({
    queryKey: [...QUERY_KEYS.FILES, root ?? '', path],
    queryFn: async () => {
      const params: Record<string, string> = { path }
      if (root) params.root = root
      const { data } = await api.get<FileEntry[]>('/files', { params })
      return data
    },
  })
}

export function useRenameFile() {
  const queryClient = useQueryClient()
  return useMutation<FileEntry, Error, RenameRequest>({
    mutationFn: async (payload) => {
      const { data } = await api.post<FileEntry>('/files/rename', payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FILES })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FOLDER_LIST })
    },
  })
}

export function useDeleteFile() {
  const queryClient = useQueryClient()
  return useMutation<any, Error, string | { path: string; root?: string }>({
    mutationFn: async (target) => {
      const params =
        typeof target === 'string'
          ? { path: target }
          : { path: target.path, ...(target.root ? { root: target.root } : {}) }
      const { data } = await api.delete('/files', { params })
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FILES })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FOLDER_LIST })
    },
  })
}

export function useMoveFile() {
  const queryClient = useQueryClient()
  return useMutation<FileEntry, Error, MoveFileRequest>({
    mutationFn: async (payload) => {
      const { data } = await api.post<FileEntry>('/files/move', payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FILES })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FOLDER_LIST })
    },
  })
}

export function useCreateDir() {
  const queryClient = useQueryClient()
  return useMutation<FileEntry, Error, CreateDirRequest>({
    mutationFn: async (payload) => {
      const { data } = await api.post<FileEntry>('/files/mkdir', payload)
      return data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FILES })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.FOLDER_LIST })
    },
  })
}

export function useFolderList() {
  return useQuery<DirGroup[]>({
    queryKey: QUERY_KEYS.FOLDER_LIST,
    queryFn: async () => {
      const { data } = await api.get<DirGroup[]>('/files/dirs')
      return data
    },
    staleTime: 30_000,
  })
}

