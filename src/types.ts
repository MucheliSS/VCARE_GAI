export interface Node {
  id: string;
  title: string;
  text: string;
  tags: string[];
}

export interface Case {
  id: string;
  title: string;
  nodes: Node[];
}

export interface CorpusItem {
  id: string;
  title: string;
  content: string;
  tags: string[];
}

export interface AppState {
  userId: string;
  flow: "A_B" | "B_A"; // A = Control, B = Scaffolded
  currentSessionIndex: number; // 0 or 1
  sessionsCompleted: number;
}
