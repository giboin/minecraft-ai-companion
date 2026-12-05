import 'dart:ui';

import 'package:flutter/material.dart';

const _blurSigma = 18.0;

class DialogBlur extends StatelessWidget {
  const DialogBlur({required this.child, super.key});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        // ignore: mindmine_lints/avoid_comments, a workaround
        // The blur ignores the pointer: a tap out of the dialog goes to the
        // barrier of the route, which closes the dialog.
        Positioned.fill(
          child: IgnorePointer(
            child: BackdropFilter(
              filter: ImageFilter.blur(sigmaX: _blurSigma, sigmaY: _blurSigma),
              child: const SizedBox.expand(),
            ),
          ),
        ),
        child,
      ],
    );
  }
}
