import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import 'mocks.dart';

ProviderContainer buildContainerOf(
  FakeMindServerService server, {
  List<Override> overrides = const [],
}) {
  final container = ProviderContainer(
    overrides: [
      mindServerServiceProvider.overrideWithValue(server),
      ...overrides,
    ],
  );
  addTearDown(container.dispose);

  return container;
}
