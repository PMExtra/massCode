---
title: Integration API
description: "Use the local massCode Integration API from launchers and other extensions to read snippets and open them in the app."
---

# Integration API

massCode runs a local HTTP API that launcher plugins, editor extensions, and scripts can use to search snippets and jump to them in the app. The API listens only on `127.0.0.1`.

## Get A Token

1. Open **Preferences** → **API**.
2. Keep the **API Port** value. The default is `4321`.
3. Enable **API integrations**.
4. Click **Generate token** and copy it. The full token is shown only after generation.

Send the token in the `Authorization` header of every request:

```text
Authorization: Bearer mc_...
```

## Available Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/snippets` | List snippets. Supports `search`, `folderId`, `tagId`, `isFavorites`, `isDeleted`, and `isInbox` query parameters. Fragment bodies are not included. |
| `GET` | `/snippets/:id` | Get one snippet with all its fragments. |
| `POST` | `/snippets/:id/open` | Show the massCode window and open the snippet. |
| `POST` | `/captures` | Save content into Code, Notes, or HTTP. Used by the [Clipper](/documentation/clipper). |

## Open A Snippet In massCode

`POST /snippets/:id/open` brings the massCode window to the front, even when it is minimized or hidden, and opens the snippet in its folder, Inbox, or Trash. Use it when a user picks a search result in a launcher.

By default the first fragment is selected. To select another fragment, pass one of these query parameters:

- `contentId`: the fragment `id` from the snippet `contents` list.
- `contentIndex`: the zero-based fragment position.

```bash
curl -X POST "http://127.0.0.1:4321/snippets/42/open?contentId=105" \
  -H "Authorization: Bearer mc_..."
```

The endpoint returns `200` with `{ "message": "Snippet opened" }` once the request is accepted. It returns `404` when the snippet or the requested fragment does not exist, and `400` when both `contentId` and `contentIndex` are passed.

::: info Deep links
The same action is available as a deep link: `masscode://goto?snippetId=42&contentId=105`. The `contentId` parameter is optional.
:::
