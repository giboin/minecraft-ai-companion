import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';

bool hasOverrideAnnotation(AnnotatedNode node) =>
    node.metadata.any((annotation) => annotation.name.name == 'override');

Iterable<AstNode> descendantsOf(
  AstNode node, {
  bool Function(AstNode child) enters = _entersAll,
}) {
  final collector = _DescendantCollector(enters);
  node.visitChildren(collector);

  return collector.descendants;
}

bool _entersAll(AstNode child) => true;

// The analyzer walks a tree with a visitor: this one collects the nodes in
// one pass, because a recursive copy of each level costs O(nodes x depth).
class _DescendantCollector extends GeneralizingAstVisitor<void> {
  _DescendantCollector(this.enters);

  final bool Function(AstNode child) enters;
  final descendants = <AstNode>[];

  @override
  void visitNode(AstNode node) {
    if (!enters(node)) return;
    descendants.add(node);
    super.visitNode(node);
  }
}
