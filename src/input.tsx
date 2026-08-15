import React, { createContext, useContext } from 'react'
import { useInput } from 'ink'

const ScreenInputContext = createContext(true)

export function ScreenInputBoundary({ active, children }: { active: boolean; children: React.ReactNode }) {
  return <ScreenInputContext.Provider value={active}>{children}</ScreenInputContext.Provider>
}

export function useScreenActive() {
  return useContext(ScreenInputContext)
}

export function useScreenInput(handler: Parameters<typeof useInput>[0]) {
  useInput(handler, { isActive: useScreenActive() })
}
