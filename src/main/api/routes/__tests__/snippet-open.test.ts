import { Elysia } from 'elysia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import snippets from '../snippets'

const context = vi.hoisted(() => ({
  dispatchDeepLink: vi.fn(),
  getSnippetById: vi.fn(),
}))

vi.mock('../../../storage', () => ({
  useStorage: () => ({
    snippets: { getSnippetById: context.getSnippetById },
  }),
}))

vi.mock('../../../deepLinks', () => ({
  dispatchDeepLink: context.dispatchDeepLink,
}))

function open(path: string) {
  return new Elysia()
    .use(snippets)
    .handle(new Request(`http://localhost${path}`, { method: 'POST' }))
}

const snippet = {
  contents: [{ id: 10 }, { id: 11 }],
  id: 42,
}

beforeEach(() => {
  vi.resetAllMocks()
  context.getSnippetById.mockImplementation((id: number) =>
    id === 42 ? snippet : null,
  )
})

describe('open snippet route', () => {
  it('opens the first fragment by default', async () => {
    const response = await open('/snippets/42/open')

    expect(response.status).toBe(200)
    expect(context.dispatchDeepLink).toHaveBeenCalledWith(
      'masscode://goto?snippetId=42&contentId=10',
    )
  })

  it.each([
    ['?contentId=11', 11],
    ['?contentIndex=1', 11],
  ])('opens the requested fragment %s', async (query, contentId) => {
    const response = await open(`/snippets/42/open${query}`)

    expect(response.status).toBe(200)
    expect(context.dispatchDeepLink).toHaveBeenCalledWith(
      `masscode://goto?snippetId=42&contentId=${contentId}`,
    )
  })

  it.each([
    ['/snippets/7/open', 404],
    ['/snippets/42/open?contentId=99', 404],
    ['/snippets/42/open?contentIndex=5', 404],
    ['/snippets/42/open?contentId=10&contentIndex=0', 400],
  ])('rejects %s with %s', async (path, status) => {
    const response = await open(path)

    expect(response.status).toBe(status)
    expect(context.dispatchDeepLink).not.toHaveBeenCalled()
  })
})
