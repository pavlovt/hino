Prices that change, as a stream of server-sent events that a client can go on with after its connection was lost.

- `POST /prices` takes `{ symbol, price }`, a text of 1 to 10 capital letters and a number above 0, and answers `204`.
- `GET /prices` answers `{ lastId, prices }`: `prices` is an object with the newest price of each symbol, as in `{ "ABC": 2.5 }`, and `lastId` is what a client sends to get every change after this answer.
- `GET /prices/events` is the stream. The data of an event is `{ symbol, price }`, and each event has an id. With `?symbol=` only the changes of that symbol are sent.
- A client that connects with the header `Last-Event-ID` first gets every change after the one with that id, in order and none twice, and then the new ones as they come. The id of a price event and the `lastId` of `GET /prices` are both such ids. Without the header the stream starts with the next change.
- The last 100 changes are kept. When a client asks for changes that are no longer there, or with an id that never was, the answer is `410`, so that it can load `GET /prices` again.
- A stream ends when the client goes away and when the app is closed.
