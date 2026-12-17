import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/detail/step_conditions_card.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';

import '../../../../../../helpers/pattern_fixtures.dart';
import '../../../../../../helpers/pump_app.dart';
import '../../../../../../helpers/tester_localizations.dart';

class _Host extends StatefulWidget {
  const _Host({required this.onChanged});

  final ValueChanged<StepDocument> onChanged;

  @override
  State<_Host> createState() => _HostState();
}

class _HostState extends State<_Host> {
  StepDocument _step = IMap(const {'type': 'obtain', 'item': 'stick'});

  @override
  Widget build(BuildContext context) => StepConditionsCard(
    step: _step,
    agentName: null,
    onChanged: (step) {
      setState(() => _step = step);
      widget.onChanged(step);
    },
  );
}

void main() {
  testWidgets('asks for the carried item once the switch is on', (
    tester,
  ) async {
    final changes = <StepDocument>[];
    await tester.pumpApp(
      SingleChildScrollView(child: _Host(onChanged: changes.add)),
      overrides: [
        mindServerServiceProvider.overrideWithValue(PatternsMindServer()),
      ],
    );
    await tester.pumpAndSettle();
    expect(find.byType(NameField), findsNothing);

    await tester.tap(find.text(tester.l10n.stepIfCarried));
    await tester.pumpAndSettle();

    expect(ifCarriedOf(changes.lastOrNull ?? const IMap.empty()), isEmpty);
    expect(find.byType(NameField), findsOneWidget);

    await tester.tap(find.text(tester.l10n.stepIfCarried));
    await tester.pumpAndSettle();

    expect(ifCarriedOf(changes.lastOrNull ?? const IMap.empty()), isNull);
    expect(find.byType(NameField), findsNothing);
  });
}
