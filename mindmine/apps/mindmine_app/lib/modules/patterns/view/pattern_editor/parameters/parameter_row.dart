import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/parameter_kind.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/document_text_field.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/parameters/parameter_kind_text.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/parameters/parameter_values.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _nameWidth = 140.0;
const _kindWidth = 140.0;

class ParameterRow extends StatefulWidget {
  const ParameterRow({
    required this.name,
    required this.parameter,
    required this.problems,
    required this.onRenamed,
    required this.onChanged,
    required this.onRemoved,
    super.key,
  });

  final String name;
  final ParameterDocument parameter;
  final IList<PatternProblem> problems;
  final ValueChanged<String> onRenamed;
  final ValueChanged<ParameterDocument> onChanged;
  final VoidCallback onRemoved;

  @override
  State<ParameterRow> createState() => _ParameterRowState();
}

class _ParameterRowState extends State<ParameterRow> {
  var _isOpen = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final textScaler = MediaQuery.textScalerOf(context);
    final name = widget.name;
    final parameter = widget.parameter;
    final problems = problemsUnder(widget.problems, parameterPath(name));

    return Column(
      crossAxisAlignment: .stretch,
      spacing: theme.spacing.s2,
      children: [
        Row(
          crossAxisAlignment: .start,
          spacing: theme.spacing.s2,
          children: [
            Expanded(
              child: Wrap(
                spacing: theme.spacing.s2,
                runSpacing: theme.spacing.s2,
                children: [
                  SizedBox(
                    width: textScaler.scale(_nameWidth),
                    child: DocumentTextField(
                      value: name,
                      label: l10n.patternParameterName,
                      onChanged: widget.onRenamed,
                    ),
                  ),
                  SizedBox(
                    width: textScaler.scale(_kindWidth),
                    child: DropdownButtonFormField<ParameterKind>(
                      isExpanded: true,
                      initialValue: parameterKindOf(parameter),
                      decoration: InputDecoration(
                        labelText: l10n.parameterKindLabel,
                      ),
                      items: [
                        for (final kind in ParameterKind.values)
                          DropdownMenuItem(
                            value: kind,
                            child: Text(kind.label(l10n)),
                          ),
                      ],
                      onChanged: (kind) => kind == null
                          ? null
                          : widget.onChanged(
                              withParameterKind(parameter, kind),
                            ),
                    ),
                  ),
                  ParameterValues(
                    name: name,
                    parameter: parameter,
                    problems: widget.problems,
                    onChanged: widget.onChanged,
                  ),
                ],
              ),
            ),
            Semantics(
              expanded: _isOpen,
              child: IconButton(
                tooltip: l10n.parameterDescription(name),
                onPressed: () => setState(() => _isOpen = !_isOpen),
                icon: Icon(_isOpen ? Icons.expand_less : Icons.expand_more),
              ),
            ),
            IconButton(
              tooltip: l10n.editorRemoveParameter(name),
              onPressed: widget.onRemoved,
              icon: const Icon(Icons.close),
            ),
          ],
        ),
        if (_isOpen)
          DocumentTextField(
            value: parameterText(parameter, docKey),
            label: l10n.patternParameterDoc,
            onChanged: (text) =>
                widget.onChanged(withParameterText(parameter, docKey, text)),
          ),
        for (final problem in problems)
          Text(
            problem.text(l10n),
            style: theme.textStyles.hint(color: theme.colors.destructive),
          ),
      ],
    );
  }
}
