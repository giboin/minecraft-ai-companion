import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/parameter_editor.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/steps/step_editor.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/structures/structures_section.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class PatternForm extends StatelessWidget {
  const PatternForm({
    required this.document,
    required this.shapes,
    required this.problems,
    required this.agentName,
    required this.onChanged,
    required this.onStructureOpened,
    super.key,
  });

  final PatternDocument document;
  final IList<StepShape> shapes;
  final IList<PatternProblem> problems;
  final String? agentName;
  final ValueChanged<PatternDocument> onChanged;
  final ValueChanged<String> onStructureOpened;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s5,
      children: [
        Text(l10n.editorGeneral, style: theme.textStyles.subtitle()),
        DocumentTextField(
          value: textOf(document, docKey),
          label: l10n.patternDocLabel,
          helper: l10n.patternDocHint,
          error: problemText(problems, '/$docKey'),
          maxLines: 4,
          onChanged: (text) => onChanged(withText(document, docKey, text)),
        ),
        DocumentTextField(
          value: textOf(document, exampleKey),
          label: l10n.editorExample,
          helper: l10n.editorExampleHint,
          error: problemText(problems, '/$exampleKey'),
          onChanged: (text) => onChanged(withText(document, exampleKey, text)),
        ),
        ParameterEditor(
          parameters: parametersOf(document),
          problems: problems,
          onChanged: (parameters) =>
              onChanged(withParameters(document, parameters)),
        ),
        StructuresSection(
          document: document,
          agentName: agentName,
          problems: problems,
          isFree: (name) => isStructureName(document, name),
          onOpened: onStructureOpened,
          onCreated: (name) {
            onChanged(withNewStructure(document, name));
            onStructureOpened(name);
          },
        ),
        StepEditor(
          steps: stepsOf(document),
          shapes: shapes,
          problems: problems,
          parameters: choiceParameters(document),
          agentName: agentName,
          onChanged: (steps) => onChanged(withSteps(document, steps)),
        ),
      ],
    );
  }
}
