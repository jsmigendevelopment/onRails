import { type MutationKey, useMutationState } from '@tanstack/react-query'

// The last mutation observer forgets earlier requests. Read all pending row IDs,
// including writes whose form has already closed. Creates have no row ID yet.
export function usePendingRows(mutationKey: MutationKey) {
  return useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: ({ state: { variables } }) =>
      variables && typeof variables === 'object' && 'id' in variables && typeof variables.id === 'string'
        ? variables.id
        : undefined,
  })
}
