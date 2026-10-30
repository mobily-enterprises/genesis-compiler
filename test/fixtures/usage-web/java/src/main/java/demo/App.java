package demo;

import java.util.List;

public class App {
    @Override
    public String toString() { return "App"; }

    public void start() {
        this.helper();
        helper();
        List.of(1);
        Runnable task = () -> helper();
        task.run();
    }

    private void helper() {}

    public static void main(String[] args) { new App().start(); }
}
