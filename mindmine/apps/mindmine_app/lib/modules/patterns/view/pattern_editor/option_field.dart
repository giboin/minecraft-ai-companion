import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/material.dart';
import 'package:mindmine_theme/mindmine_theme.dart';

class OptionField extends StatelessWidget {
  const OptionField({
    required this.label,
    required this.value,
    required this.options,
    required this.onChanged,
    super.key,
  });

  final String label;
  final String value;
  final IList<String> options;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final shown = value.isEmpty || options.contains(value)
        ? options
        : options.add(value);

    return DropdownButtonFormField<String>(
      isExpanded: true,
      initialValue: value.isEmpty ? null : value,
      decoration: InputDecoration(labelText: label),
      items: [
        for (final option in shown)
          DropdownMenuItem(
            value: option,
            child: Text(option, style: theme.textStyles.data()),
          ),
      ],
      onChanged: (option) => option == null ? null : onChanged(option),
    );
  }
}
