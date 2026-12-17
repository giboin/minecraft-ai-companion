import 'package:flutter/material.dart';

class DocumentTextField extends StatefulWidget {
  const DocumentTextField({
    required this.value,
    required this.onChanged,
    this.label,
    this.helper,
    this.error,
    this.isWrong = false,
    this.maxLines = 1,
    this.style,
    super.key,
  });

  final String value;
  final ValueChanged<String> onChanged;
  final String? label;
  final String? helper;
  final String? error;
  final bool isWrong;
  final int maxLines;
  final TextStyle? style;

  @override
  State<DocumentTextField> createState() => _DocumentTextFieldState();
}

class _DocumentTextFieldState extends State<DocumentTextField> {
  late final _controller = TextEditingController(text: widget.value);

  @override
  void didUpdateWidget(DocumentTextField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.value != _controller.text) _controller.text = widget.value;
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: _controller,
      onChanged: widget.onChanged,
      minLines: 1,
      maxLines: widget.maxLines,
      style: widget.style,
      decoration: InputDecoration(
        labelText: widget.label,
        helperText: widget.helper,
        helperMaxLines: 2,
        errorText: widget.error,
        error: widget.isWrong && widget.error == null
            ? const SizedBox.shrink()
            : null,
        errorMaxLines: 3,
      ),
    );
  }
}
