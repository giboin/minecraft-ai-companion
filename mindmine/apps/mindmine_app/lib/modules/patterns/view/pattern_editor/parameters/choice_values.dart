import 'package:flutter/material.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

const _addWidth = 160.0;

class ChoiceValues extends StatefulWidget {
  const ChoiceValues({
    required this.parameter,
    required this.onChanged,
    super.key,
  });

  final ParameterDocument parameter;
  final ValueChanged<ParameterDocument> onChanged;

  @override
  State<ChoiceValues> createState() => _ChoiceValuesState();
}

class _ChoiceValuesState extends State<ChoiceValues> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _add(String choice) {
    widget.onChanged(withChoiceAdded(widget.parameter, choice));
    _controller.clear();
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final l10n = context.l10n;
    final parameter = widget.parameter;
    final defaultChoice = parameter[defaultKey];

    return Wrap(
      spacing: theme.spacing.s2,
      runSpacing: theme.spacing.s2,
      crossAxisAlignment: .center,
      children: [
        for (final choice in parameterChoices(parameter))
          InputChip(
            tooltip: l10n.parameterChoiceDefault(choice),
            label: Text(choice, style: theme.textStyles.data()),
            selected: choice == defaultChoice,
            onSelected: (isDefault) => widget.onChanged(
              withDefault(parameter, isDefault ? choice : null),
            ),
            deleteButtonTooltipMessage: l10n.editorRemove(choice),
            onDeleted: () =>
                widget.onChanged(withChoiceRemoved(parameter, choice)),
          ),
        SizedBox(
          width: MediaQuery.textScalerOf(context).scale(_addWidth),
          child: TextField(
            controller: _controller,
            decoration: InputDecoration(
              labelText: l10n.parameterAddChoice,
              suffixIcon: IconButton(
                tooltip: l10n.parameterAddChoice,
                onPressed: () => _add(_controller.text),
                icon: const Icon(Icons.add),
              ),
            ),
            onSubmitted: _add,
          ),
        ),
      ],
    );
  }
}
