/** ทำงานทีละอย่างตามลำดับ เพื่อให้สลิปค้างและสลิปใหม่ไม่ชนกัน */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  add<T>(job: () => Promise<T>): Promise<T> {
    const result = this.tail.then(job);
    this.tail = result.catch(() => {});
    return result;
  }

  /** รอให้งานที่รับไว้แล้วเสร็จทั้งหมด */
  async idle(): Promise<void> {
    await this.tail;
  }
}
