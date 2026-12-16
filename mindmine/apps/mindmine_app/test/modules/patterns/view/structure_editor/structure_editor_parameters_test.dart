import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_owner.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/mocks.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

const _identity = (name: 'pen', owner: PatternOwner.library, agentName: null);

IMap<String, Object?> _document({int width = 3, Object right = '=width - 1'}) =>
    IMap<String, Object?>({
      'format': 1,
      'name': 'pen',
      'doc': 'A pen.',
      'params': {
        'width': {'default': width, 'min': 3, 'max': 15},
      },
      'structures': {
        'pen': {
          'boxes': [
            {
              'block': 'oak_fence',
              'from': const [0, 0, 0],
              'to': [right, 0, 0],
            },
          ],
        },
      },
      'steps': const [
        {'type': 'structure', 'name': 'pen'},
      ],
    });

// ignore: mindmine_lints/avoid_comments, a workaround
// A row of fences as wide as the width of the preview, or as the default of
// the document when the preview gives no width.
class _LayoutServer extends FakeMindServerService {
  @override
  Future<Object?> request(
    String event,
    IList<Object?> arguments, {
    Duration timeout = const Duration(seconds: 10),
  }) async {
    if (event != 'layout-structure') return super.request(event, arguments);
    final width = switch ((arguments.getOrNull(2), arguments.firstOrNull)) {
      ({'width': final int asked}, _) => asked,
      (_, final Object document) => int.parse(
        _defaultWidth.firstMatch(document.toString())?.group(1) ?? '3',
      ),
      _ => 3,
    };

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

final _defaultWidth = RegExp(r'default: (\d+)');

void _stay() {}

Future<ProviderContainer> _pumpEditor(
  WidgetTester tester, {
  required WindowConfigData variant,
}) async {
  final container = ProviderContainer.test(
    overrides: [
      mindServerServiceProvider.overrideWithValue(_LayoutServer()),
      itemIconProvider.overrideWith((_, _) => testItemIcon),
    ],
  );
  container.read(patternDraftsProvider.notifier).keep(_identity, (
    document: _document(),
    agentName: null,
  ));
  await tester.pumpApp(
    UncontrolledProviderScope(
      container: container,
      // ignore: mindmine_lints/avoid_comments, a workaround
      // The app's pages are painted on a colour of their own.
      child: const ColoredBox(
        color: Colors.black,
        child: StructureEditor(
          identity: _identity,
          name: 'pen',
          onClosed: _stay,
        ),
      ),
    ),
    windowConfig: variant,
  );
  await tester.pumpAndSettle();

  return container;
}

String? _draftOf(ProviderContainer container) =>
    switch (container.read(patternDraftsProvider)[_identity]) {
      final draft? => documentText(draft.document),
      null => null,
    };

// ignore: mindmine_lints/avoid_comments, a workaround
// The cells of the grid, not the row of the zone that puts them.
Finder get _fences => find.bySemanticsLabel(RegExp(r'^right .*oak_fence$'));

void main() {
  testAdaptiveWidgets('a formula picked for a corner is written in the draft', (
    tester,
    variant,
  ) async {
    final container = await _pumpEditor(tester, variant: variant);
    await tester.tap(find.text('oak_fence'));
    await tester.pumpAndSettle();

    await tester.tap(find.widgetWithText(TextField, '=width - 1'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ChoiceChip, 'width - 2'));
    await tester.pumpAndSettle();

    expect(
      _draftOf(container),
      equals(documentText(_document(right: '=width - 2'))),
    );
  });

  testAdaptiveWidgets('the values of the preview become the defaults', (
    tester,
    variant,
  ) async {
    final container = await _pumpEditor(tester, variant: variant);
    tester.widget<Slider>(find.byType(Slider)).onChanged?.call(7);
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();
    expect(_fences, findsNWidgets(7));

    await tester.tap(find.text(tester.l10n.structureKeepDefaults));
    await tester.pumpAndSettle();

    expect(_draftOf(container), equals(documentText(_document(width: 7))));
    expect(find.text(tester.l10n.structureKeepDefaults), findsNothing);
    expect(_fences, findsNWidgets(7));
  });

  testAdaptiveWidgets('the grid follows a draft changed out of the editor', (
    tester,
    variant,
  ) async {
    final container = await _pumpEditor(tester, variant: variant);
    expect(_fences, findsNWidgets(3));

    container.read(patternDraftsProvider.notifier).keep(_identity, (
      document: _document(width: 5),
      agentName: null,
    ));
    // ignore: mindmine_lints/avoid_comments, a workaround
    // The grid waits for the typing to stop before it asks for a layout.
    await tester.pump(const Duration(seconds: 1));
    await tester.pumpAndSettle();

    expect(_fences, findsNWidgets(5));
  });

  testAdaptiveWidgets('a parameter under the pointer lights what follows it', (
    tester,
    variant,
  ) async {
    await _pumpEditor(tester, variant: variant);
    final mouse = await tester.createGesture(kind: .mouse);
    addTearDown(mouse.removePointer);
    await mouse.addPointer(location: .zero);
    await mouse.moveTo(tester.getCenter(find.text('width').first));
    await tester.pumpAndSettle();

    await tester.expectGolden<StructureEditor>(
      variant,
      suffix: 'parameter_hovered',
    );
  });
}
