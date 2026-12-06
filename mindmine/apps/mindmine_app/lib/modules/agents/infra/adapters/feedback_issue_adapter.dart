const _urlKey = 'url';

Uri? adaptFeedbackIssue(Object? response) {
  return switch (response) {
    {_urlKey: final String url} => Uri.tryParse(url),
    _ => null,
  };
}
