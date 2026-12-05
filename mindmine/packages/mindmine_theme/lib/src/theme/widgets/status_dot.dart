import 'package:flutter/widgets.dart';

const _dotSize = 9.0;

class StatusDot extends StatelessWidget {
  const StatusDot({required this.color, super.key});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return SizedBox.square(
      dimension: _dotSize,
      child: DecoratedBox(
        decoration: BoxDecoration(color: color, shape: .circle),
      ),
    );
  }
}
