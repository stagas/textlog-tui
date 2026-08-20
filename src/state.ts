import type { AppAction, AppState } from './types'

export const initialState: AppState = { stack: [{ kind: 'feed', feed: 'hot' }] }
export function reducer(state: AppState, action: AppAction): AppState {
  if (action.type === 'push') return { ...state, stack: [...state.stack, action.screen], status: undefined }
  if (action.type === 'replace') {
    return { ...state, stack: [...state.stack.slice(0, -1), action.screen], status: undefined }
  }
  if (action.type === 'back') {
    return state.stack.length > 1
      ? { ...state, stack: state.stack.slice(0, -1), status: undefined }
      : state
  }
  return action.text
    ? { ...state, status: { text: action.text, error: action.error } }
    : { ...state, status: undefined }
}
