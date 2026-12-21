import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'
import { QUERY_KEYS } from '@/lib/constants'
import { AppSettings } from '@/types/settings'

export function useSettings() {
  return useQuery<AppSettings>({
    queryKey: QUERY_KEYS.SETTINGS,
    queryFn: async () => {
      const { data } = await api.get<AppSettings>('/settings')
      return data
    },
  })
}

export function useUpdateSettings() {
  const queryClient = useQueryClient()
  return useMutation<AppSettings, Error, Partial<AppSettings>>({
    mutationFn: async (payload) => {
      const { data } = await api.put<AppSettings>('/settings', payload)
      return data
    },
    onSuccess: (data) => {
      queryClient.setQueryData(QUERY_KEYS.SETTINGS, data)
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.SETTINGS })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOADS })
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.DOWNLOAD_STATS })
    },
  })
}
