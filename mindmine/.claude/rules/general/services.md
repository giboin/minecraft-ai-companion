---
paths: "**/services/**"
---

# Services

- A service isolates one dependency (a storage, a sensor, an SDK) from the app.
  The app can then replace it in the tests or change its implementation
  without other changes.
- A service has no static method, so that a test can replace it. When it
  must be a singleton, give it an `instance` getter.
- A provider of dependency injection gives the service to the app. A test
  replaces this provider.
- Before you write a service, copy the structure of an existing service of
  the project.
