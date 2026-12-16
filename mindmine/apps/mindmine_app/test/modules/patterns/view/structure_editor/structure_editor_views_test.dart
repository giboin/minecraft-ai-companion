import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../helpers/mocks.dart';
import '../../../../helpers/pattern_fixtures.dart';
import '../../../../helpers/pump_app.dart';
import '../../../../helpers/tester_localizations.dart';

const PatternIdentity _identity = (
  name: 'pen',
  owner: .shared,
  agentName: null,
);

void _stay() {}

extension on WidgetTester {
  Future<void> pumpPenEditor(WindowConfigData variant) async {
    final container = ProviderContainer.test(
      overrides: [
        mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
        itemIconProvider.overrideWith((_, _) => testItemIcon),
      ],
    );
    container.read(patternDraftsProvider.notifier).keep(_identity, (
      document: IMap<String, Object?>(penDocumentJson),
      agentName: null,
    ));
    await pumpApp(
      UncontrolledProviderScope(
        container: container,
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
    await pumpAndSettle();
  }

  Future<void> showView(String label) async {
    await tap(find.text(label));
    await pumpAndSettle();
  }
}

void main() {
  group('StructureEditor', () {
    testAdaptiveWidgets('renders the view from the top', (
      tester,
      variant,
    ) async {
      await tester.pumpPenEditor(variant);

      await tester.expectGolden<StructureEditor>(variant, suffix: 'top');
    });

    testAdaptiveWidgets('renders the view from the front', (
      tester,
      variant,
    ) async {
      await tester.pumpPenEditor(variant);

      await tester.showView(tester.l10n.structureViewFront);

      await tester.expectGolden<StructureEditor>(variant, suffix: 'front');
    });

    testAdaptiveWidgets('renders the 3D view', (tester, variant) async {
      await tester.pumpPenEditor(variant);

      await tester.showView(tester.l10n.structureViewSolid);

      await tester.expectGolden<StructureEditor>(variant, suffix: 'solid');
    });

    testAdaptiveWidgets('renders a zone selected', (tester, variant) async {
      await tester.pumpPenEditor(variant);

      await tester.tap(find.text('{wood}_fence'));
      await tester.pumpAndSettle();

      await tester.expectGolden<StructureEditor>(variant, suffix: 'zone');
    });
  });
}
