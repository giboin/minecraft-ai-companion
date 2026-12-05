import 'package:flutter/widgets.dart';

class AppTap extends StatelessWidget {
  const AppTap({
    required this.onTap,
    required this.child,
    this.semanticLabel,
    super.key,
  });

  final VoidCallback? onTap;
  final String? semanticLabel;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final onTap = this.onTap;

    return MergeSemantics(
      child: Semantics(
        button: true,
        enabled: onTap != null,
        label: semanticLabel,
        child: FocusableActionDetector(
          enabled: onTap != null,
          mouseCursor: onTap == null ? .defer : SystemMouseCursors.click,
          actions: {
            if (onTap != null)
              ActivateIntent: CallbackAction<ActivateIntent>(
                onInvoke: (_) => onTap(),
              ),
          },
          child: GestureDetector(behavior: .opaque, onTap: onTap, child: child),
        ),
      ),
    );
  }
}
