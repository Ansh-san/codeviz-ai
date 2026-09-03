import { useState } from 'react';
import { ChevronDown, Code2, Trash2, Play, LayoutGrid, Layers, Zap } from 'lucide-react';

const PYTHON_SAMPLE = `class BinarySearchTree:
    """A Binary Search Tree implementation."""
    
    def __init__(self):
        self.root = None

    def insert(self, value):
        """Insert a value into the BST."""
        if self.root is None:
            self.root = Node(value)
        else:
            self._insert_recursive(self.root, value)

    def _insert_recursive(self, node, value):
        if value < node.value:
            if node.left is None:
                node.left = Node(value)
            else:
                self._insert_recursive(node.left, value)
        else:
            if node.right is None:
                node.right = Node(value)
            else:
                self._insert_recursive(node.right, value)

    def search(self, value):
        """Search for a value in the BST."""
        return self._search_recursive(self.root, value)

    def _search_recursive(self, node, value):
        if node is None or node.value == value:
            return node
        if value < node.value:
            return self._search_recursive(node.left, value)
        return self._search_recursive(node.right, value)

    def inorder_traversal(self):
        """Return sorted list via in-order traversal."""
        result = []
        self._inorder(self.root, result)
        return result

    def _inorder(self, node, result):
        if node:
            self._inorder(node.left, result)
            result.append(node.value)
            self._inorder(node.right, result)

    def delete(self, value):
        """Delete a node from the BST."""
        self.root = self._delete_recursive(self.root, value)

    def _delete_recursive(self, node, value):
        if node is None:
            return node
        if value < node.value:
            node.left = self._delete_recursive(node.left, value)
        elif value > node.value:
            node.right = self._delete_recursive(node.right, value)
        else:
            if node.left is None:
                return node.right
            elif node.right is None:
                return node.left
            min_node = self._find_min(node.right)
            node.value = min_node.value
            node.right = self._delete_recursive(node.right, min_node.value)
        return node

    def _find_min(self, node):
        current = node
        while current.left is not None:
            current = current.left
        return current


class Node:
    def __init__(self, value):
        self.value = value
        self.left = None
        self.right = None
`;

const JAVA_SAMPLE = `import java.util.NoSuchElementException;

public class LinkedList<T> {
    
    private Node<T> head;
    private int size;
    
    public LinkedList() {
        this.head = null;
        this.size = 0;
    }
    
    public void addFirst(T data) {
        Node<T> newNode = new Node<>(data);
        newNode.next = head;
        head = newNode;
        size++;
    }
    
    public void addLast(T data) {
        Node<T> newNode = new Node<>(data);
        if (head == null) {
            head = newNode;
        } else {
            Node<T> current = head;
            while (current.next != null) {
                current = current.next;
            }
            current.next = newNode;
        }
        size++;
    }
    
    public T removeFirst() {
        if (head == null) throw new NoSuchElementException();
        T data = head.data;
        head = head.next;
        size--;
        return data;
    }
    
    public boolean contains(T data) {
        Node<T> current = head;
        while (current != null) {
            if (current.data.equals(data)) return true;
            current = current.next;
        }
        return false;
    }
    
    public int size() {
        return size;
    }
    
    public void reverse() {
        Node<T> prev = null;
        Node<T> current = head;
        while (current != null) {
            Node<T> next = current.next;
            current.next = prev;
            prev = current;
            current = next;
        }
        head = prev;
    }
    
    private static class Node<T> {
        T data;
        Node<T> next;
        Node(T data) { this.data = data; }
    }
}
`;

const JAVASCRIPT_SAMPLE = `// Quick-sort implementation in JavaScript
function quickSort(arr) {
  if (arr.length <= 1) return arr;
  const pivot = arr[Math.floor(arr.length / 2)];
  const left  = arr.filter(x => x < pivot);
  const mid   = arr.filter(x => x === pivot);
  const right = arr.filter(x => x > pivot);
  return [...quickSort(left), ...mid, ...quickSort(right)];
}

const binarySearch = (arr, target) => {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] === target) return mid;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
};

class Stack {
  constructor() { this.items = []; }
  push(val) { this.items.push(val); }
  pop()  { return this.items.pop(); }
  peek() { return this.items[this.items.length - 1]; }
  isEmpty() { return this.items.length === 0; }
}
`;

const TYPESCRIPT_SAMPLE = `// Merge-sort with TypeScript type annotations
function mergeSort<T>(arr: T[], cmp: (a: T, b: T) => number = (a, b) => (a < b ? -1 : 1)): T[] {
  if (arr.length <= 1) return arr;
  const mid = Math.floor(arr.length / 2);
  const left  = mergeSort(arr.slice(0, mid), cmp);
  const right = mergeSort(arr.slice(mid), cmp);
  return merge(left, right, cmp);
}

function merge<T>(l: T[], r: T[], cmp: (a: T, b: T) => number): T[] {
  const result: T[] = [];
  let i = 0, j = 0;
  while (i < l.length && j < r.length) {
    result.push(cmp(l[i], r[j]) <= 0 ? l[i++] : r[j++]);
  }
  return [...result, ...l.slice(i), ...r.slice(j)];
}

class MinHeap<T> {
  private data: T[] = [];
  constructor(private cmp: (a: T, b: T) => number) {}
  push(val: T): void { this.data.push(val); this.bubbleUp(); }
  pop(): T | undefined {
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) { this.data[0] = last; this.sinkDown(); }
    return top;
  }
  private bubbleUp(): void {
    let i = this.data.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.cmp(this.data[i], this.data[parent]) < 0) {
        [this.data[i], this.data[parent]] = [this.data[parent], this.data[i]];
        i = parent;
      } else break;
    }
  }
  private sinkDown(): void {
    let i = 0;
    const n = this.data.length;
    while (true) {
      const l = 2 * i + 1, r = 2 * i + 2;
      let smallest = i;
      if (l < n && this.cmp(this.data[l], this.data[smallest]) < 0) smallest = l;
      if (r < n && this.cmp(this.data[r], this.data[smallest]) < 0) smallest = r;
      if (smallest === i) break;
      [this.data[i], this.data[smallest]] = [this.data[smallest], this.data[i]];
      i = smallest;
    }
  }
}
`;

const SAMPLES = {
  python: PYTHON_SAMPLE,
  java: JAVA_SAMPLE,
  javascript: JAVASCRIPT_SAMPLE,
  typescript: TYPESCRIPT_SAMPLE
};

export default function CodeEditor({ code, language, onCodeChange, onLanguageChange, onParse, loading, isWakingUp, viewMode, onViewModeChange }) {
  const [showSamples, setShowSamples] = useState(false);

  const loadSample = () => {
    onCodeChange(SAMPLES[language]);
    setShowSamples(false);
  };

  const clearCode = () => {
    onCodeChange('');
  };

  const lineCount = code.split('\n').length;

  return (
    <div className="code-editor">
      {/* Editor Header — Row 1: title + utility buttons */}
      <div className="code-editor__header code-editor__header--top">
        <div className="code-editor__title">
          <Code2 size={15} className="code-editor__title-icon" />
          <span>Code Input</span>
        </div>
        <div className="code-editor__actions">
          {/* Sample Button */}
          <button
            className="editor-action-btn"
            onClick={loadSample}
            title={`Load ${language} sample`}
            id="btn-load-sample"
          >
            <ChevronDown size={13} />
            Sample
          </button>

          {/* Clear Button */}
          <button
            className="editor-action-btn editor-action-btn--danger"
            onClick={clearCode}
            title="Clear editor"
            id="btn-clear-editor"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* Editor Header — Row 2: lang selector + view mode toggle */}
      <div className="code-editor__header code-editor__header--bottom">
        {/* Language Selector */}
        <div className="lang-selector">
          <button
            className={`lang-btn ${language === 'python' ? 'lang-btn--active' : ''}`}
            onClick={() => onLanguageChange('python')}
            id="lang-python"
          >
            Python
          </button>
          <button
            className={`lang-btn ${language === 'java' ? 'lang-btn--active' : ''}`}
            onClick={() => onLanguageChange('java')}
            id="lang-java"
          >
            Java
          </button>
          <button
            className={`lang-btn ${language === 'javascript' ? 'lang-btn--active' : ''}`}
            onClick={() => onLanguageChange('javascript')}
            id="lang-javascript"
          >
            JS
          </button>
          <button
            className={`lang-btn ${language === 'typescript' ? 'lang-btn--active' : ''}`}
            onClick={() => onLanguageChange('typescript')}
            id="lang-typescript"
          >
            TS
          </button>
        </div>

        {/* View Mode Toggle — only shown when prop is provided (Paste Code tab only) */}
        {onViewModeChange && (
          <div className="view-mode-toggle" role="group" aria-label="Visualization mode">
            <button
              className={`view-mode-btn ${viewMode === 'simple' ? 'view-mode-btn--active' : ''}`}
              onClick={() => onViewModeChange('simple')}
              id="btn-simple-mode"
              title="Simple Mode — clean card view for single functions"
            >
              <Layers size={11} />
              Simple
            </button>
            <button
              className={`view-mode-btn ${viewMode === 'codebase' ? 'view-mode-btn--active' : ''}`}
              onClick={() => onViewModeChange('codebase')}
              id="btn-codebase-mode"
              title="Codebase Mode — full class/method graph"
            >
              <LayoutGrid size={11} />
              Codebase
            </button>
          </div>
        )}
      </div>

      {/* Editor Body */}
      <div className="code-editor__body">
        <div className="code-editor__line-numbers" aria-hidden="true">
          {Array.from({ length: lineCount }, (_, i) => (
            <span key={i + 1} className="line-num">{i + 1}</span>
          ))}
        </div>
        <textarea
          id="code-textarea"
          className="code-editor__textarea"
          value={code}
          onChange={e => onCodeChange(e.target.value)}
          placeholder={`Paste your ${{ python: 'Python', java: 'Java', javascript: 'JavaScript', typescript: 'TypeScript' }[language] ?? language} code here...\n\nOr click "Sample" to load a demo.`}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
        />
      </div>

      {/* Editor Footer */}
      <div className="code-editor__footer">
        <span className="editor-stat">{lineCount} lines</span>
        <span className="editor-stat">{code.length} chars</span>
        <button
          id="btn-parse"
          className="parse-btn"
          onClick={onParse}
          disabled={loading || !code.trim()}
        >
          {loading ? (
            <>
              <span className="spinner" /> {isWakingUp ? 'Waking up...' : 'Parsing...'}
            </>
          ) : (
            <>
              <Play size={14} /> Parse Code
            </>
          )}
        </button>
      </div>

      {/* Cold-start banner — shown only after 5 s of waiting */}
      {isWakingUp && (
        <div className="waking-up-banner" role="status" aria-live="polite">
          <Zap size={13} className="waking-up-banner__icon" />
          <span>
            <strong>Waking up the server…</strong> The free hosting tier spins
            down when idle. First request may take up to a minute.
          </span>
        </div>
      )}
    </div>
  );
}
