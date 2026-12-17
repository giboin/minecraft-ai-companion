import 'dart:async';

import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';

import '../../../helpers/mocks.dart';
import '../../../helpers/pattern_fixtures.dart';
import '../../../helpers/provider_container.dart';

class _CheckingServer extends FakeMindServerService {
  _CheckingServer()
    : super(responses: IMap({'list-patterns': uncheckedPatternsJson}));

  final checks = <Completer<Object?>>[];

  @override
  Future<Object?> request(
    String event,
    IList<Object?> arguments, {
    Duration timeout = const Duration(seconds: 10),
  }) {
    if (event != 'check-patterns') {
      return super.request(event, arguments, timeout: timeout);
    }
    final check = Completer<Object?>();
    checks.add(check);

    return check.future;
  }
}

Future<ProviderContainer> _listedContainerOf(
  FakeMindServerService server,
) async {
  final container = buildContainerOf(server);
  container.listen(patternsProvider, (previous$, next$) {});
  await pumpEventQueue();

  return container;
}

bool? _isChecked(ProviderContainer container) =>
    container.read(patternsProvider).value?.every((entry) => entry.isChecked);

void main() {
  group('Patterns', () {
    test(
      'gives the list at once, then the list that the check gives',
      () async {
        final server = _CheckingServer();
        final container = await _listedContainerOf(server);
        final listed = _isChecked(container);

        server.checks.lastOrNull?.complete(patternsJson);
        await pumpEventQueue();

        expect(listed, isFalse);
        expect(_isChecked(container), isTrue);
      },
    );

    test('gives an error when the check gives no list', () async {
      final server = _CheckingServer();
      final container = await _listedContainerOf(server);

      server.checks.lastOrNull?.complete(const {'patterns': null});
      await pumpEventQueue();

      expect(container.read(patternsProvider).hasError, isTrue);
    });

    test('leaves out the check of a list that is old', () async {
      final server = _CheckingServer();
      final container = await _listedContainerOf(server);
      final oldCheck = server.checks.lastOrNull;

      container.read(patternsProvider.notifier).refresh();
      await pumpEventQueue();
      oldCheck?.complete(patternsJson);
      await pumpEventQueue();

      expect(_isChecked(container), isFalse);
    });

    test('asks for no check when the list is checked', () async {
      final server = FakeMindServerService(
        responses: const IMapConst({'list-patterns': patternsJson}),
      );

      await _listedContainerOf(server);

      expect(
        server.emittedEvents.where(
          (event) => event.firstOrNull == 'check-patterns',
        ),
        isEmpty,
      );
    });
  });
}
