import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';
import 'package:mindmine/modules/patterns/domain/usecases/name_groups.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_icon.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_option_row.dart';
import 'package:mindmine/modules/patterns/view/pattern_editor/name_picker/name_picker_panel.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class NameField extends StatelessWidget {
  const NameField({
    required this.label,
    required this.value,
    required this.names,
    required this.kind,
    required this.parameters,
    required this.agentName,
    required this.onChanged,
    this.isWrong = false,
    super.key,
  });

  final String label;
  final bool isWrong;
  final String value;
  final PatternNames names;
  final NameKind kind;
  final IList<ParameterNameOption> parameters;
  final String? agentName;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final known = knownName(names: names, parameters: parameters, name: value);

    return MenuAnchor(
      menuChildren: [
        Builder(
          builder: (context) => NamePickerPanel(
            names: names,
            kind: kind,
            parameters: parameters,
            agentName: agentName,
            value: value,
            onPicked: (name) {
              MenuController.maybeOf(context)?.close();
              onChanged(name);
            },
          ),
        ),
      ],
      builder: (context, controller, _) => InkWell(
        onTap: () => controller.isOpen ? controller.close() : controller.open(),
        child: InputDecorator(
          isFocused: controller.isOpen,
          decoration: InputDecoration(
            labelText: label,
            suffixIcon: const Icon(Icons.arrow_drop_down),
            error: isWrong ? const SizedBox.shrink() : null,
          ),
          child: Row(
            spacing: theme.spacing.s2,
            children: [
              if (value.isNotEmpty)
                NameIcon(option: known, agentName: agentName, size: iconSize),
              Expanded(
                child: Text(
                  value,
                  style: theme.textStyles.data(
                    color: known == null ? theme.colors.warning : null,
                  ),
                  maxLines: 1,
                  overflow: .ellipsis,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
