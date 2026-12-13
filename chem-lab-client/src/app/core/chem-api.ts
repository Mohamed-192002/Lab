import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { AnalysisResult, BoardDto, ChemElement, CompletionResult, Line } from './models';

@Injectable({ providedIn: 'root' })
export class ChemApi {
  private http = inject(HttpClient);
  private base = '/api';

  elements() {
    return this.http.get<ChemElement[]>(`${this.base}/elements`);
  }

  analyze(equation: string) {
    return this.http.post<AnalysisResult>(`${this.base}/chemistry/analyze`, { equation });
  }

  /** Ask the AI which reaction this is: products, catalyst, heat, temperature, pressure. */
  complete(equation: string) {
    return this.http.post<CompletionResult>(`${this.base}/chemistry/complete`, { equation });
  }

  /** A reaction described in words ("تفاعل المية") → its equation(s) with conditions. */
  describe(text: string) {
    return this.http.post<CompletionResult>(`${this.base}/chemistry/describe`, { text });
  }

  boards() {
    return this.http.get<BoardDto[]>(`${this.base}/boards`);
  }

  board(id: number) {
    return this.http.get<BoardDto>(`${this.base}/boards/${id}`);
  }

  createBoard(title: string, lines: Line[]) {
    return this.http.post<BoardDto>(`${this.base}/boards`, { title, lines });
  }

  updateBoard(id: number, title: string, lines: Line[]) {
    return this.http.put<BoardDto>(`${this.base}/boards/${id}`, { title, lines });
  }

  deleteBoard(id: number) {
    return this.http.delete<void>(`${this.base}/boards/${id}`);
  }
}
