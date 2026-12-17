import 'package:adaptive_test/adaptive_test.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_shape_adapter.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/step_editor.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/step_list.dart';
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

class _DocumentHost extends StatefulWidget {
  const _DocumentHost({required this.document, required this.onChanged});

  final PatternDocument document;
  final ValueChanged<IList<StepDocument>> onChanged;

  @override
  State<_DocumentHost> createState() => _DocumentHostState();
}

class _DocumentHostState extends State<_DocumentHost> {
  late var _document = widget.document;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    child: StepEditor(
      document: _document,
      shapes: adaptStepShapes(stepSchemaJson),
      problems: const IList.empty(),
      agentName: null,
      onChanged: (steps) {
        setState(() => _document = withSteps(_document, steps));
        widget.onChanged(steps);
      },
    ),
  );
}

extension on WidgetTester {
  Future<List<IList<StepDocument>>> pumpDocument(
    PatternDocument document, {
    WindowConfigData? variant,
  }) async {
    final changes = <IList<StepDocument>>[];
    await pumpApp(
      _DocumentHost(document: document, onChanged: changes.add),
      windowConfig: variant,
      overrides: [
        mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
      ],
    );
    await pumpAndSettle();

    return changes;
  }

  Future<List<IList<StepDocument>>> pumpSteps() =>
      pumpDocument(withSteps(const IMap.empty(), [_obtain, _structure].lock));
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

final _rowsOfList = find.descendant(
  of: find.byType(StepList),
  matching: find.byType(AppTap),
);

Finder _rowOf(int index) => _rowsOfList.at(index);

void main() {
  group('StepEditor', () {
    testWidgets('adds a step of the first type at the end', (tester) async {
      final changes = await tester.pumpSteps();

      await tester.tap(find.text(tester.l10n.editorAddStep));
      await tester.pumpAndSettle();

      expect(changes.lastOrNull?.length, equals(3));
      expect(changes.lastOrNull?.lastOrNull?['type'], equals('obtain'));
      expect(_rowsOfList, findsNWidgets(3));
    });

    testWidgets('moves a step down and shows the new order', (tester) async {
      final changes = await tester.pumpSteps();

      await tester.tap(find.byTooltip(tester.l10n.editorMoveStepDown(1)));
      await tester.pumpAndSettle();

      expect(changes.lastOrNull, equals([_structure, _obtain].lock));
      expect(
        find.descendant(of: _rowOf(0), matching: find.text('structure')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: _rowOf(1), matching: find.text('obtain')),
        findsOneWidget,
      );
    });

    testWidgets('moves a step up', (tester) async {
      final changes = await tester.pumpSteps();

      await tester.tap(_rowOf(1));
      await tester.pumpAndSettle();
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
      await tester.tap(_rowOf(1));
      await tester.pumpAndSettle();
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
      expect(_rowsOfList, findsOneWidget);
      expect(
        find.descendant(of: _rowOf(0), matching: find.text('structure')),
        findsOneWidget,
      );
    });
    testWidgets('switches a flag field over the page backdrop', (tester) async {
      final changes = <IList<StepDocument>>[];
      await tester.pumpApp(
        AppBackdrop(
          child: StepEditor(
            document: withSteps(
              const IMap.empty(),
              [
                IMap<String, Object?>(const {'type': 'sleep', 'now': true}),
              ].lock,
            ),
            shapes: adaptStepShapes(_flagSchemaJson),
            problems: const IList.empty(),
            agentName: null,
            onChanged: changes.add,
          ),
        ),
        overrides: [
          mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
        ],
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(Switch).first);
      await tester.pumpAndSettle();

      expect(changes.lastOrNull?.firstOrNull?['now'], isFalse);
    });

    testWidgets('links a field to a parameter of the same kind', (
      tester,
    ) async {
      final changes = await tester.pumpDocument(
        IMap(penDocumentJson).add('steps', [_obtain.unlock]),
      );

      await tester.tap(find.byTooltip(tester.l10n.stepLink('count')));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(MenuItemButton, '=width'));
      await tester.pumpAndSettle();

      expect(changes.lastOrNull?.firstOrNull?['count'], equals('=width'));
      expect(find.byTooltip(tester.l10n.stepUnlink('count')), findsOneWidget);
    });

    testWidgets('gives an argument to the pattern that a step calls', (
      tester,
    ) async {
      final changes = await tester.pumpDocument(
        IMap(penDocumentJson).add('steps', [
          {'type': 'do', 'pattern': 'field'},
        ]),
      );

      await tester.tap(find.byType(DropdownButtonFormField<String>).last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('carrot').last);
      await tester.pumpAndSettle();

      expect(
        changes.lastOrNull?.firstOrNull?['args'],
        equals({'crop': 'carrot'}),
      );
    });

    testAdaptiveWidgets('renders a script step', (tester, variant) async {
      await tester.pumpDocument(
        IMap(penDocumentJson).add('steps', [
          {
            'type': 'script',
            'ensures': {
              'block': '@gate',
              'is': ['oak_fence_gate'],
            },
            'do': ['place oak_fence_gate @gate', 'say The gate is in.'],
          },
        ]),
        variant: variant,
      );

      await tester.expectGolden<StepEditor>(variant, suffix: 'script');
    });

    testAdaptiveWidgets('renders a step that calls a pattern', (
      tester,
      variant,
    ) async {
      await tester.pumpDocument(
        IMap(penDocumentJson).add('steps', [
          {
            'type': 'do',
            'pattern': 'field',
            'args': {'crop': '=wood'},
            'if_carried': 'wheat_seeds',
          },
        ]),
        variant: variant,
      );

      await tester.expectGolden<StepEditor>(variant, suffix: 'call');
    });
  });
}
