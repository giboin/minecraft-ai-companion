import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/brick_shape_adapter.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/script/script_line_row.dart';

import '../../../../../../helpers/pattern_fixtures.dart';
import '../../../../../../helpers/pump_app.dart';

class _LineHost extends StatefulWidget {
  const _LineHost({required this.line, required this.onChanged});

  final String line;
  final ValueChanged<String> onChanged;

  @override
  State<_LineHost> createState() => _LineHostState();
}

class _LineHostState extends State<_LineHost> {
  late var _line = widget.line;

  @override
  Widget build(BuildContext context) => ScriptLineRow(
    number: 1,
    line: _line,
    bricks: adaptBrickShapes(stepSchemaJson),
    marks: const IList.empty(),
    problems: const IList.empty(),
    onChanged: (line) {
      setState(() => _line = line);
      widget.onChanged(line);
    },
    onRemoved: () {},
  );
}

extension on WidgetTester {
  Future<List<String>> pumpLine(String line) async {
    final changes = <String>[];
    await pumpApp(_LineHost(line: line, onChanged: changes.add));
    await pumpAndSettle();

    return changes;
  }
}

void main() {
  testWidgets('shows an argument once the one before it is given', (
    tester,
  ) async {
    final changes = await tester.pumpLine('place');

    expect(find.widgetWithText(TextField, 'at'), findsNothing);

    await tester.enterText(find.widgetWithText(TextField, 'block'), 'torch');
    await tester.pumpAndSettle();

    expect(changes.lastOrNull, equals('place torch'));
    expect(find.widgetWithText(TextField, 'at'), findsOneWidget);
  });

  testWidgets('keeps the space that the player types at the end', (
    tester,
  ) async {
    final changes = await tester.pumpLine('say hi');

    await tester.enterText(find.widgetWithText(TextField, 'hi'), 'hi ');
    await tester.pumpAndSettle();

    expect(changes.lastOrNull, equals('say hi '));
    expect(find.widgetWithText(TextField, 'hi '), findsOneWidget);
  });
}
