import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/parameters/add_parameter_button.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/parameters/parameter_row.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class ParameterEditor extends StatelessWidget {
  const ParameterEditor({
    required this.parameters,
    required this.problems,
    required this.onChanged,
    super.key,
  });

  final IMap<String, ParameterDocument> parameters;
  final IList<PatternProblem> problems;
  final ValueChanged<IMap<String, ParameterDocument>> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;

    return GlassPanel(
      padding: theme.edgeInsets.p4,
      child: Column(
        crossAxisAlignment: .stretch,
        spacing: theme.spacing.s4,
        children: [
          Text(l10n.patternParametersTitle, style: theme.textStyles.subtitle()),
          for (final MapEntry(key: name, value: parameter)
              in parameters.entries)
            ParameterRow(
              name: name,
              parameter: parameter,
              problems: problems,
              onRenamed: (renamed) => onChanged(
                _renamed(parameters, from: name, to: renamed.trim()),
              ),
              onChanged: (changed) => onChanged(parameters.add(name, changed)),
              onRemoved: () => onChanged(parameters.remove(name)),
            ),
          Align(
            alignment: .centerLeft,
            child: AddParameterButton(
              onAdded: (kind) => onChanged(
                parameters.add(_freeName(parameters), newParameterOf(kind)),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

IMap<String, ParameterDocument> _renamed(
  IMap<String, ParameterDocument> parameters, {
  required String from,
  required String to,
}) {
  if (to.isEmpty || parameters.containsKey(to)) return parameters;

  return {
    for (final MapEntry(:key, :value) in parameters.entries)
      key == from ? to : key: value,
  }.lock;
}

String _freeName(IMap<String, ParameterDocument> parameters) =>
    Iterable.generate(
      parameters.length + 1,
      (index) => 'parameter_${index + 1}',
    ).firstWhere(
      (name) => !parameters.containsKey(name),
      orElse: () => 'parameter',
    );
