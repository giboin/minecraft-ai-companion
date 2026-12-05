import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mindmine/modules/agents/domain/models/setting_input.dart';
import 'package:mindmine/modules/agents/domain/models/setting_spec.dart';

final _numberCharacters = RegExp('[-0-9.]');

class SettingControl extends StatefulWidget {
  const SettingControl({
    required this.spec,
    required this.input,
    required this.onChanged,
    super.key,
  });

  final SettingSpec spec;
  final SettingInput input;
  final ValueChanged<SettingInput> onChanged;

  @override
  State<SettingControl> createState() => _SettingControlState();
}

class _SettingControlState extends State<SettingControl> {
  late final _controller = TextEditingController(text: widget.input.text);

  @override
  void didUpdateWidget(SettingControl oldWidget) {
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
    final text = widget.input.text;

    return switch ((spec.type, spec.options.isNotEmpty)) {
      (.boolean, _) => Switch(
        value: widget.input.isEnabled,
        onChanged: (isEnabled) =>
            widget.onChanged(.boolean(isEnabled: isEnabled)),
      ),
      (.string, true) => DropdownButtonFormField<String>(
        key: ValueKey(text),
        initialValue: text,
        isExpanded: true,
        onChanged: (option) {
          if (option != null) widget.onChanged(.text(option));
        },
        items: [
          for (final option in {...spec.options, text})
            DropdownMenuItem(
              value: option,
              child: Text(option, overflow: .ellipsis),
            ),
        ],
      ),
      (.number || .string || .array || .object, _) => TextField(
        controller: _controller,
        onChanged: (newText) => widget.onChanged(.text(newText)),
        inputFormatters: [
          if (spec.type == .number)
            FilteringTextInputFormatter.allow(_numberCharacters),
        ],
      ),
    };
  }
}
