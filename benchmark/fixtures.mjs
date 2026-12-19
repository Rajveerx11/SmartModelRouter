import { requestFor as originalRequest } from "./cases.mjs";

export function requestFor(catalog, c) {
  const req = originalRequest(catalog, c);
  if (c.fixture === "split") {
    req.models.forEach((model,i) => {
      model.webSearch = i % 2 === 0;
      model.fileWrite = !model.webSearch;
    });
  }
  return req;
}
