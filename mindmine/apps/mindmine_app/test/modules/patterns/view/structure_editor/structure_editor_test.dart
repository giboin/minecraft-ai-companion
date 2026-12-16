import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/mocks.dart';
import '../../../../helpers/pump_app.dart';

const _entry = PatternEntry(
  name: 'pen',
  doc: 'A pen.',
  owner: .library,
  agentName: null,
  parameters: IListConst([]),
  example: null,
  steps: IListConst([]),
  problems: IListConst([]),
);

const _tooWide = 'width goes from 3 to 15, not 64';

const _document = IMapConst<String, Object?>({
  'format': 1,
  'name': 'pen',
  'doc': 'A pen.',
  'params': {
    'width': {'default': 3, 'min': 3, 'max': 64},
  },
  'structures': {'pen': <String, Object?>{}},
  'steps': [
    {'type': 'structure', 'name': 'pen'},
  ],
});

// ignore: mindmine_lints/avoid_comments, a workaround
// A row of fences as wide as the width asked for.
class _LayoutServer extends FakeMindServerService {
  @override
  Future<Object?> request(
    String event,
    IList<Object?> arguments, {
    Duration timeout = const Duration(seconds: 10),
  }) async {
    if (event != 'layout-structure') return super.request(event, arguments);
    final width = switch (arguments.getOrNull(2)) {
      {'width': final int asked} => asked,
      _ => 3,
    };
    if (width > 15) {
      return {
        'success': false,
        'error': _tooWide,
        'problems': [
          {'path': '/args/width', 'message': _tooWide},
        ],
      };
    }

    return {
      'success': true,
      'cells': [
        for (var right = 0; right < width; right++)
          {'x': right, 'y': 0, 'z': 0, 'block': 'oak_fence', 'box': 0},
      ],
      'marks': <String, Object?>{},
      'args': {'width': width},
    };
  }
}

void _stay() {}

void main() {
  testWidgets('an impossible width is said under its slider', (tester) async {
    final container = ProviderContainer.test(
      overrides: [mindServerServiceProvider.overrideWithValue(_LayoutServer())],
    );
    container.read(patternDraftsProvider.notifier).keep(_entry.identity, (
      document: _document,
      agentName: null,
    ));
    await tester.pumpApp(
      UncontrolledProviderScope(
        container: container,
        // ignore: mindmine_lints/avoid_comments, a workaround
        // The app's pages are painted on a colour of their own.
        child: ColoredBox(
          color: Colors.black,
          child: StructureEditor(
            identity: _entry.identity,
            name: 'pen',
            onClosed: _stay,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.bySemanticsLabel(RegExp(r'^right .*oak_fence$')),
      findsNWidgets(3),
    );

    tester.widget<Slider>(find.byType(Slider)).onChanged?.call(7);
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(
      find.bySemanticsLabel(RegExp(r'^right .*oak_fence$')),
      findsNWidgets(7),
    );

    tester.widget<Slider>(find.byType(Slider)).onChanged?.call(64);
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(find.text(_tooWide), findsOneWidget);
    expect(
      find.bySemanticsLabel(RegExp(r'^right .*oak_fence$')),
      findsNWidgets(7),
    );
  });
}
