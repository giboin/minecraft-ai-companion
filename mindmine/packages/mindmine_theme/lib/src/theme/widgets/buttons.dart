import 'package:flutter/material.dart';

const _loaderSize = 20.0;
const _loaderStrokeWidth = 2.0;

class ThemeFilledButton extends StatelessWidget {
  const ThemeFilledButton({
    required this.onPressed,
    required this.label,
    this.isLoading = false,
    super.key,
  });
  final VoidCallback onPressed;
  final bool isLoading;
  final String label;

  @override
  Widget build(BuildContext context) {
    return FilledButton(
      onPressed: isLoading ? null : onPressed,
      child: isLoading ? const _LoadingButtonContent() : Text(label),
    );
  }
}

class _LoadingButtonContent extends StatelessWidget {
  const _LoadingButtonContent();

  @override
  Widget build(BuildContext context) {
    return const SizedBox.square(
      dimension: _loaderSize,
      child: CircularProgressIndicator(strokeWidth: _loaderStrokeWidth),
    );
  }
}
