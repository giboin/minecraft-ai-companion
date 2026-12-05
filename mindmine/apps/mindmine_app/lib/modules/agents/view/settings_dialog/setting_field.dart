import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';

final _numberCharacters = RegExp('[-0-9.]');

class SettingField extends StatefulWidget {
  const SettingField({
    required this.spec,
    required this.input,
    required this.onChanged,
    super.key,
  });

  final SettingSpec spec;
  final SettingInput input;
  final ValueChanged<SettingInput> onChanged;

  @override
  State<SettingField> createState() => _SettingFieldState();
}

class _SettingFieldState extends State<SettingField> {
  late final _controller = TextEditingController(text: widget.input.text);

  @override
  void didUpdateWidget(SettingField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_controller.text != widget.input.text) {
      _controller.text = widget.input.text;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final spec = widget.spec;

    return Tooltip(
      message: spec.description,
      child: switch (spec.type) {
        .boolean => CheckboxListTile(
          value: widget.input.isEnabled,
          onChanged: (isChecked) =>
              widget.onChanged(.boolean(isEnabled: isChecked ?? false)),
          title: Text(spec.key),
          dense: true,
          controlAffinity: .leading,
        ),
        .number || .string || .array || .object => TextField(
          controller: _controller,
          onChanged: (text) => widget.onChanged(.text(text)),
          inputFormatters: [
            if (spec.type == .number)
              FilteringTextInputFormatter.allow(_numberCharacters),
          ],
          decoration: InputDecoration(
            labelText: spec.key,
            border: const OutlineInputBorder(),
            isDense: true,
          ),
        ),
      },
    );
  }
}
