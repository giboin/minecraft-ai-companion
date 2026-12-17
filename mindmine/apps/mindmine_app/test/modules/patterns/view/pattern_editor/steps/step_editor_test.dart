import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_shape_adapter.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/step_editor.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/step_row.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

import '../../../../../helpers/pattern_fixtures.dart';
import '../../../../../helpers/pump_app.dart';
import '../../../../../helpers/tester_localizations.dart';

final _obtain = IMap<String, Object?>(const {
  'type': 'obtain',
  'item': 'oak_fence',
  'count': 20,
});
final _structure = IMap<String, Object?>(const {
  'type': 'structure',
  'name': 'pen',
});

class _StepsHost extends StatefulWidget {
  const _StepsHost({required this.onChanged});

  final ValueChanged<IList<StepDocument>> onChanged;

  @override
  State<_StepsHost> createState() => _StepsHostState();
}

class _StepsHostState extends State<_StepsHost> {
  IList<StepDocument> _steps = [_obtain, _structure].lock;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    child: StepEditor(
      steps: _steps,
      shapes: adaptStepShapes(stepSchemaJson),
      problems: const IList.empty(),
      parameters: const IList.empty(),
      agentName: null,
      onChanged: (steps) {
        setState(() => _steps = steps);
        widget.onChanged(steps);
      },
    ),
  );
}

extension on WidgetTester {
  Future<List<IList<StepDocument>>> pumpSteps() async {
    final changes = <IList<StepDocument>>[];
    await pumpApp(
      _StepsHost(onChanged: changes.add),
      overrides: [
        mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
      ],
    );
    await pumpAndSettle();

    return changes;
  }
}

const _flagSchemaJson = {
  'schema': {
    'steps': [
      {
        'properties': {
          'type': {'const': 'sleep'},
          'now': {'type': 'boolean'},
        },
        'required': ['type'],
      },
    ],
  },
};

Finder _typeOfRow(int index) => find
    .descendant(
      of: find.byType(StepRow).at(index),
      matching: find.byType(DropdownButtonFormField<String>),
    )
    .first;

void main() {
  group('StepEditor', () {
    testWidgets('adds a step of the first type at the end', (tester) async {
      final changes = await tester.pumpSteps();

      await tester.tap(find.text(tester.l10n.editorAddStep));
      await tester.pumpAndSettle();

      expect(changes.lastOrNull?.length, equals(3));
      expect(changes.lastOrNull?.lastOrNull?['type'], equals('obtain'));
      expect(find.byType(StepRow), findsNWidgets(3));
    });

    testWidgets('moves a step down and shows the new order', (tester) async {
      final changes = await tester.pumpSteps();

      await tester.tap(find.byTooltip(tester.l10n.editorMoveStepDown(1)));
      await tester.pumpAndSettle();

      expect(changes.lastOrNull, equals([_structure, _obtain].lock));
      expect(
        find.descendant(of: _typeOfRow(0), matching: find.text('structure')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: _typeOfRow(1), matching: find.text('obtain')),
        findsOneWidget,
      );
    });

    testWidgets('moves a step up', (tester) async {
      final changes = await tester.pumpSteps();

      await tester.tap(find.byTooltip(tester.l10n.editorMoveStepUp(2)));
      await tester.pumpAndSettle();

      expect(changes.lastOrNull, equals([_structure, _obtain].lock));
    });

    testWidgets('moves neither the first step up nor the last one down', (
      tester,
    ) async {
      await tester.pumpSteps();

      expect(
        tester
            .widget<IconButton>(
              find.widgetWithIcon(IconButton, Icons.arrow_upward).first,
            )
            .onPressed,
        isNull,
      );
      expect(
        tester
            .widget<IconButton>(
              find.widgetWithIcon(IconButton, Icons.arrow_downward).last,
            )
            .onPressed,
        isNull,
      );
    });

    testWidgets('removes a step', (tester) async {
      final changes = await tester.pumpSteps();

      await tester.tap(find.byTooltip(tester.l10n.editorRemoveStep(1)));
      await tester.pumpAndSettle();

      expect(changes.lastOrNull, equals([_structure].lock));
      expect(find.byType(StepRow), findsOneWidget);
      expect(
        find.descendant(of: _typeOfRow(0), matching: find.text('structure')),
        findsOneWidget,
      );
    });
    testWidgets('switches a flag field over the page backdrop', (tester) async {
      final changes = <IList<StepDocument>>[];
      await tester.pumpApp(
        AppBackdrop(
          child: StepEditor(
            steps: [
              IMap<String, Object?>(const {'type': 'sleep', 'now': true}),
            ].lock,
            shapes: adaptStepShapes(_flagSchemaJson),
            problems: const IList.empty(),
            parameters: const IList.empty(),
            agentName: null,
            onChanged: changes.add,
          ),
        ),
        overrides: [
          mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
        ],
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();

      expect(changes.lastOrNull?.firstOrNull?['now'], isFalse);
    });
  });
}
