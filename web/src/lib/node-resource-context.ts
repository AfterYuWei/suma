import { createContext, useContext } from 'react'
import type { DockerNode } from './nodes'

export const NodeResourceContext = createContext<DockerNode | null>(null)

export function useResourceNode() {
  const node = useContext(NodeResourceContext)
  if (!node) throw new Error('Missing Docker node for resource route')
  return node
}
