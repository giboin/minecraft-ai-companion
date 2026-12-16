import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/experimental/mutation.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// A server that stops before its answer gives no answer: the caller reads a
// refusal all the same.
Future<Object?> requestMindServerAnswer(
  MutationTransaction tsx,
  String event,
  IList<Object?> arguments,
) async {
  final service = tsx.get(mindServerServiceProvider);
  if (!service.isConnected) return null;
  try {
    return await service.request(event, arguments);
  } on TimeoutException {
    return null;
  }
}
