let clearCache: (() => void) | undefined

export function registerPointCloudCacheClearer(clearer: () => void) {
  clearCache = clearer
}

export function clearRegisteredPointCloudCache() {
  clearCache?.()
}
